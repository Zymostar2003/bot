// The community chat's state, read by React with useSyncExternalStore (components/social-chat). Only logged-in
// users get the chat. The database connection (and the Firebase SDK) is loaded the first time someone opens it;
// after that it reconnects by itself on later visits so the unread badge works.

import { HISTORY, MAX_NAME, MAX_TEXT, MIN_NAME, SEND_GAP_MS, TChatBackend, TChatMessage } from './types';

export type TChatStatus = 'idle' | 'connecting' | 'ready' | 'error';

export type TSocialChatState = {
    logged_in: boolean;
    open: boolean;
    status: TChatStatus;
    /** Why the chat can't connect or the last action failed, in plain words. */
    error: string | null;
    messages: TChatMessage[];
    /** Users with the chat connected right now. */
    online: number;
    /** This device's chat user id. */
    uid: string;
    /** The name shown on this user's messages; empty until they pick one. */
    name: string;
    /** A suggestion for the name box (the account's first name). */
    suggested_name: string;
    /** Messages from others since the chat was last open. */
    unread: number;
    sending: boolean;
};

const KEY = { name: 'social_chat_name', seen: 'social_chat_seen', joined: 'social_chat_joined' };

const storage = {
    get: (key: string) => {
        try {
            return localStorage.getItem(key) ?? '';
        } catch {
            return '';
        }
    },
    set: (key: string, value: string) => {
        try {
            localStorage.setItem(key, value);
        } catch {
            // private mode: the chat still works, it just forgets the name
        }
    },
};

/** A tidy display name: single spaces, no control characters, at most MAX_NAME characters. */
export const cleanName = (name: string) =>
    name
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_NAME);

export const isValidName = (name: string) => cleanName(name).length >= MIN_NAME;

/** Firebase errors in words a user can act on. */
// The short Firebase code, e.g. "auth/configuration-not-found" or "PERMISSION_DENIED", shown after the message
// so a screenshot of the error says exactly what Firebase answered. Never includes keys or tokens.
export const errorCode = (error: unknown): string => {
    const code = (error as { code?: unknown })?.code;
    if (typeof code === 'string' && code) return code.slice(0, 60);
    const message = String((error as Error)?.message ?? error ?? '');
    const found = message.match(/\(([a-z]+\/[a-z0-9-]+)\)|\b([A-Z]+_[A-Z_]+)\b/);
    return (found?.[1] || found?.[2] || '').slice(0, 60);
};

const describeCause = (text: string): string => {
    if (/configuration-not-found|operation-not-allowed|admin-restricted-operation/.test(text))
        return 'The chat is not switched on yet: in Firebase, open Authentication, press Get started and enable Anonymous sign-in.';
    if (
        /unauthorized-domain|requests-from-referer|referer|api-key-not-valid|invalid-api-key|app-not-authorized/.test(
            text
        )
    )
        return "Firebase refused this site's address: allow it for the Firebase API key and in Authentication → Settings → Authorized domains.";
    if (/permission[_-]denied/.test(text)) return 'The chat database refused this. Its rules may not be set up yet.';
    if (/network|offline|unavailable|timeout/.test(text)) return 'Could not reach the chat. Check your connection.';
    return 'Something went wrong with the chat. Try again.';
};

export const describeError = (error: unknown): string => {
    const text = `${(error as { code?: string })?.code ?? ''} ${(error as Error)?.message ?? error}`.toLowerCase();
    const code = errorCode(error);
    const message = describeCause(text);
    return code ? `${message} (${code})` : message;
};

const initial = (): TSocialChatState => ({
    logged_in: false,
    open: false,
    status: 'idle',
    error: null,
    messages: [],
    online: 0,
    uid: '',
    name: cleanName(storage.get(KEY.name)),
    suggested_name: '',
    unread: 0,
    sending: false,
});

export class SocialChat {
    private state = initial();
    private listeners = new Set<() => void>();
    private backend: TChatBackend | null = null;
    private connecting: Promise<void> | null = null;
    private last_sent = 0;

    constructor(
        private readonly loadBackend: () => Promise<TChatBackend>,
        private readonly now: () => number = () => Date.now()
    ) {}

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };

    get = () => this.state;

    private set(patch: Partial<TSocialChatState>) {
        this.state = { ...this.state, ...patch };
        this.listeners.forEach(fn => fn());
    }

    /** Called with the account state: the chat exists only for logged-in users. */
    setLoggedIn(logged_in: boolean, suggested_name = '') {
        if (logged_in === this.state.logged_in && suggested_name === this.state.suggested_name) return;
        if (!logged_in) {
            this.backend?.disconnect();
            this.backend = null;
            this.connecting = null;
            this.state = { ...initial(), name: this.state.name };
            this.listeners.forEach(fn => fn());
            return;
        }
        const was_logged_in = this.state.logged_in;
        this.set({ logged_in, suggested_name: cleanName(suggested_name) });
        // Someone who has used the chat before reconnects in the background, so they see new messages arrive.
        if (!was_logged_in && storage.get(KEY.joined)) this.connect();
    }

    openChat() {
        if (!this.state.logged_in) return;
        this.set({ open: true });
        this.markSeen();
        storage.set(KEY.joined, '1');
        this.connect();
    }

    closeChat() {
        this.set({ open: false });
    }

    setName(name: string) {
        const clean = cleanName(name);
        if (!isValidName(clean)) return false;
        storage.set(KEY.name, clean);
        this.set({ name: clean });
        return true;
    }

    /** Retries a failed connection. */
    retry() {
        this.backend = null;
        this.connecting = null;
        this.connect();
    }

    connect(): Promise<void> {
        if (this.connecting) return this.connecting;
        this.set({ status: 'connecting', error: null });
        this.connecting = (async () => {
            try {
                const backend = this.backend ?? (await this.loadBackend());
                this.backend = backend;
                const uid = await backend.connect({
                    onMessages: messages => this.receive(messages),
                    onOnline: online => this.set({ online }),
                    onError: error => this.set({ status: 'error', error: describeError(error) }),
                });
                if (!this.state.logged_in) {
                    backend.disconnect();
                    return;
                }
                if (this.state.status === 'connecting') this.set({ status: 'ready', uid });
                else this.set({ uid });
                // Messages can arrive before the id is known: count them again without this user's own.
                if (!this.state.open) this.countUnread();
            } catch (error) {
                this.connecting = null;
                this.set({ status: 'error', error: describeError(error) });
            }
        })();
        return this.connecting;
    }

    private receive(list: TChatMessage[]) {
        const messages = [...list].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id)).slice(-HISTORY);
        this.set({ messages });
        if (this.state.open) this.markSeen();
        else this.countUnread();
    }

    private markSeen() {
        const latest = this.state.messages[this.state.messages.length - 1]?.ts ?? 0;
        if (latest > Number(storage.get(KEY.seen) || 0)) storage.set(KEY.seen, String(latest));
        if (this.state.unread) this.set({ unread: 0 });
    }

    private countUnread() {
        const seen = Number(storage.get(KEY.seen) || 0);
        const unread = this.state.messages.filter(m => m.ts > seen && m.uid !== this.state.uid).length;
        if (unread !== this.state.unread) this.set({ unread });
    }

    /** Sends a message as this user. Resolves false (with `error` set) when it can't. */
    async send(raw: string): Promise<boolean> {
        const text = raw.trim();
        const { status, uid, name, sending } = this.state;
        if (!text || sending || status !== 'ready' || !this.backend || !name) return false;
        if (text.length > MAX_TEXT) {
            this.set({ error: `Messages can be at most ${MAX_TEXT} characters.` });
            return false;
        }
        if (this.now() - this.last_sent < SEND_GAP_MS) {
            this.set({ error: 'Slow down a little: one message every 2 seconds.' });
            return false;
        }
        this.set({ sending: true, error: null });
        try {
            await this.backend.send({ uid, name, text });
            this.last_sent = this.now();
            this.set({ sending: false });
            return true;
        } catch (error) {
            this.set({ sending: false, error: describeError(error) });
            return false;
        }
    }

    /** Deletes one of this user's own messages. */
    async remove(id: string) {
        const message = this.state.messages.find(m => m.id === id);
        if (!message || message.uid !== this.state.uid || !this.backend) return;
        try {
            await this.backend.remove(id);
        } catch (error) {
            this.set({ error: describeError(error) });
        }
    }
}

export const socialChat = new SocialChat(() =>
    import(/* webpackChunkName: "social-chat-firebase" */ './firebase-backend').then(m => m.createFirebaseBackend())
);
