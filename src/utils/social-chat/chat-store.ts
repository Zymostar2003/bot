// The community chat's state, read by React with useSyncExternalStore (components/social-chat). Only logged-in
// users get the chat. The database connection (and the Firebase SDK) is loaded the first time someone opens it;
// after that it reconnects by itself on later visits so the unread badge works.

import { debugLog, isChatTestOff } from '../debug-console';
import { NETWORK_RESTORED_EVENT } from '../network-recovery';
import { PAGE_WAKE_EVENT } from '../page-lifecycle';
import { mentions } from './features';
import {
    AVATAR_COLORS,
    EDIT_WINDOW_MS,
    hasLink,
    HISTORY,
    MAX_BIO,
    MAX_MARKET,
    MAX_NAME,
    MAX_QUOTE,
    MAX_TEXT,
    MIN_NAME,
    SEND_GAP_MS,
    TChatBackend,
    TChatMessage,
    TChatProfile,
    TChatReactions,
    TChatTyping,
    TProfileInput,
    TReactionKind,
    TYPING_IDLE_MS,
    TYPING_SEND_MS,
    TYPING_SHOW_MS,
} from './types';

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
    /** Ids of the users with the chat connected right now. */
    online_uids: string[];
    reactions: TChatReactions;
    /** Names of the other users typing right now. */
    typing: string[];
    /** This user's profile, once loaded or made. */
    profile: TChatProfile | null;
    /** Unread messages that @mention this user. */
    mentions: number;
    /** No sound or vibration for new messages. */
    muted: boolean;
    /** This user's messages the server has not confirmed yet (a clock instead of a tick). */
    pending: string[];
};

const KEY = {
    name: 'social_chat_name',
    seen: 'social_chat_seen',
    joined: 'social_chat_joined',
    hidden: 'social_chat_hidden',
    muted: 'social_chat_muted',
};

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

/** "Delete for me" remembers at most this many message ids on the device. */
const MAX_HIDDEN = 300;

const loadHidden = (): string[] => {
    try {
        const ids = JSON.parse(storage.get(KEY.hidden) || '[]');
        return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
    } catch {
        return [];
    }
};

/** A tidy display name: single spaces, no control characters, at most MAX_NAME characters. */
export const cleanName = (name: string) =>
    name
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_NAME);

/** A name others can see: long enough, and not a web address (the database rules refuse those). */
export const isValidName = (name: string) => cleanName(name).length >= MIN_NAME && !hasLink(cleanName(name));

/** A colour for a user's avatar: their chosen one, else one picked from their id so it never changes. */
export const colorIndex = (uid: string, color?: number) => {
    if (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < AVATAR_COLORS.length)
        return color;
    let hash = 0;
    for (let i = 0; i < uid.length; i++) hash = (hash * 31 + uid.charCodeAt(i)) | 0;
    return Math.abs(hash) % AVATAR_COLORS.length;
};

export const avatarColor = (uid: string, color?: number) => AVATAR_COLORS[colorIndex(uid, color)];

/** One or two letters for an avatar: "Ann Trader" -> "AT", "bob" -> "B". */
export const initials = (name: string) =>
    name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map(word => Array.from(word)[0]?.toUpperCase() ?? '')
        .join('') || '?';

export const canEdit = (message: TChatMessage, uid: string, now = Date.now()) =>
    message.uid === uid && now - message.ts < EDIT_WINDOW_MS;

const LINK_ERROR = "Links aren't allowed in the chat.";
const NAME_LINK_ERROR = "Chat names can't look like a web address (like site.co.ke). Please pick another name.";

/** The saved name, unless it is one the chat refuses (an earlier version allowed web addresses). */
const savedName = () => {
    const name = cleanName(storage.get(KEY.name));
    return isValidName(name) ? name : '';
};
/** A saved name the chat now refuses, to explain why the name form is back. */
export const refusedSavedName = () => {
    const name = cleanName(storage.get(KEY.name));
    return name && !isValidName(name) ? name : '';
};

/** Firebase errors in words a user can act on. */
// The short Firebase code, e.g. "auth/configuration-not-found" or "PERMISSION_DENIED", shown after the message
// so a screenshot of the error says exactly what Firebase answered. Never includes keys or tokens.
const errorCode = (error: unknown): string => {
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
    if (/permission[_-]denied/.test(text))
        return 'The chat database refused this. Publish the latest chat rules in Firebase (Realtime Database → Rules).';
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
    name: savedName(),
    suggested_name: '',
    unread: 0,
    sending: false,
    online_uids: [],
    reactions: {},
    typing: [],
    profile: null,
    mentions: 0,
    muted: storage.get(KEY.muted) === '1',
    pending: [],
});

let audio: AudioContext | null = null;

/** A short tone for a new message (higher for an @mention), and a buzz on phones for a mention. */
const chime = (mention: boolean) => {
    try {
        if (mention) navigator.vibrate?.([30, 60, 30]);
        const Context =
            window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return;
        audio = audio ?? new Context();
        const t = audio.currentTime;
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.frequency.value = mention ? 880 : 660;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.32);
    } catch {
        // No sound allowed yet (the page needs a tap first) or no audio: the badge still shows.
    }
};

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export class SocialChat {
    private state = initial();
    private listeners = new Set<() => void>();
    private backend: TChatBackend | null = null;
    private connecting: Promise<void> | null = null;
    /** The last connect() failed (e.g. it ran while the network was down): retried when the network is back. */
    private connect_failed = false;
    private last_sent = 0;
    /** Every message the room sent, before "Delete for me" hides some on this device. */
    private all: TChatMessage[] = [];
    private hidden = new Set(loadHidden());
    /** The newest message time already known, so only later ones sound (0: the first list is not in yet). */
    private newest = 0;
    /** Others typing: when each was last seen typing (this device's clock, so clocks need not agree). */
    private typing_seen = new Map<string, { name: string; ts: number; at: number }>();
    private typing_timer: ReturnType<typeof setTimeout> | null = null;
    /** When this user last told the others they are typing (0: not typing). */
    private typing_sent_at = 0;
    private typing_idle: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly loadBackend: () => Promise<TChatBackend>,
        private readonly now: () => number = () => Date.now(),
        private readonly alert: (mention: boolean) => void = chime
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

    private clearTimers() {
        if (this.typing_timer) clearTimeout(this.typing_timer);
        if (this.typing_idle) clearTimeout(this.typing_idle);
        this.typing_timer = null;
        this.typing_idle = null;
        this.typing_seen.clear();
        this.typing_sent_at = 0;
    }

    /** Called with the account state: the chat exists only for logged-in users. */
    setLoggedIn(logged_in: boolean, suggested_name = '') {
        if (logged_in === this.state.logged_in && suggested_name === this.state.suggested_name) return;
        if (!logged_in) {
            this.backend?.disconnect();
            this.backend = null;
            this.connecting = null;
            this.connect_failed = false;
            this.last_sent = 0;
            this.newest = 0;
            this.clearTimers();
            this.state = { ...initial(), name: this.state.name, muted: this.state.muted };
            this.listeners.forEach(fn => fn());
            return;
        }
        const was_logged_in = this.state.logged_in;
        // Messages this device deleted for itself (read again: another account may have logged in).
        if (!was_logged_in) this.hidden = new Set(loadHidden());
        this.set({
            logged_in,
            suggested_name: cleanName(suggested_name),
            // On login, the name saved on this device (unless the chat would refuse it).
            ...(was_logged_in ? {} : { name: savedName() }),
        });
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
        this.stopTyping();
        this.set({ open: false });
    }

    setName(name: string) {
        const clean = cleanName(name);
        if (hasLink(clean)) {
            this.set({ error: NAME_LINK_ERROR });
            return false;
        }
        if (!isValidName(clean)) return false;
        storage.set(KEY.name, clean);
        this.set({ name: clean, error: null });
        this.syncProfile();
        return true;
    }

    /** Retries a failed connection. */
    retry() {
        this.backend = null;
        this.connecting = null;
        this.connect();
    }

    /** The network is back or the page woke: a connection that failed meanwhile is tried again, so the chat does
     * not stay on its error until someone taps Retry. A working one recovers by itself (see firebase-backend.ts). */
    recover = () => {
        if (this.state.logged_in && this.connect_failed) this.retry();
    };

    connect(): Promise<void> {
        // The debug test without the chat (?debug=1&chat=off): Firebase is never loaded or connected.
        if (isChatTestOff()) {
            debugLog('chat', 'not connected (test without the chat)');
            this.set({
                status: 'error',
                error: 'The chat is off for a test. Open the site without chat=off to use it.',
            });
            return Promise.resolve();
        }
        if (this.connecting) return this.connecting;
        this.set({ status: 'connecting', error: null });
        this.connect_failed = false;
        this.connecting = (async () => {
            try {
                const backend = this.backend ?? (await this.loadBackend());
                this.backend = backend;
                const uid = await backend.connect({
                    onMessages: messages => this.receive(messages),
                    onOnline: uids => this.set({ online: uids.length, online_uids: uids }),
                    onReactions: reactions => this.set({ reactions }),
                    onTyping: typing => this.receiveTyping(typing),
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
                this.syncProfile();
            } catch (error) {
                this.connecting = null;
                this.connect_failed = true;
                this.set({ status: 'error', error: describeError(error) });
            }
        })();
        return this.connecting;
    }

    private receive(list: TChatMessage[]) {
        this.all = list;
        const messages = [...list]
            .filter(m => !this.hidden.has(m.id))
            .sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
            .slice(-HISTORY);
        this.set({ messages });
        this.announce(messages);
        if (this.state.open) this.markSeen();
        else this.countUnread();
    }

    /** Sounds for messages from others that arrive while the chat is closed or the page is in the background. */
    private announce(messages: TChatMessage[]) {
        const latest = messages.reduce((max, m) => Math.max(max, m.ts), 0);
        const known = this.newest;
        this.newest = Math.max(known, latest, 1);
        if (!known) return;
        const fresh = messages.filter(m => m.ts > known && m.uid !== this.state.uid);
        if (!fresh.length || this.state.muted) return;
        const away = !this.state.open || (typeof document !== 'undefined' && document.hidden);
        if (away) this.alert(fresh.some(m => mentions(m.text, this.state.name)));
    }

    toggleMute() {
        const muted = !this.state.muted;
        storage.set(KEY.muted, muted ? '1' : '');
        this.set({ muted });
    }

    private markSeen() {
        const latest = this.state.messages[this.state.messages.length - 1]?.ts ?? 0;
        if (latest > Number(storage.get(KEY.seen) || 0)) storage.set(KEY.seen, String(latest));
        if (this.state.unread || this.state.mentions) this.set({ unread: 0, mentions: 0 });
    }

    private countUnread() {
        const seen = Number(storage.get(KEY.seen) || 0);
        const fresh = this.state.messages.filter(m => m.ts > seen && m.uid !== this.state.uid);
        const unread = fresh.length;
        const mentioned = fresh.filter(m => mentions(m.text, this.state.name)).length;
        if (unread !== this.state.unread || mentioned !== this.state.mentions)
            this.set({ unread, mentions: mentioned });
    }

    /** The avatar colour index this user posts with. */
    get color() {
        return colorIndex(this.state.uid, this.state.profile?.color);
    }

    /** Sends a message as this user, optionally as a reply. Resolves false (with `error` set) when it can't. */
    async send(raw: string, reply_to?: TChatMessage): Promise<boolean> {
        const text = raw.trim();
        const { status, uid, name, sending } = this.state;
        if (!text || sending || status !== 'ready' || !this.backend || !name) return false;
        if (!isValidName(name)) {
            // The rules would refuse every message under this name: ask for another one.
            this.set({ name: '', error: NAME_LINK_ERROR });
            return false;
        }
        if (text.length > MAX_TEXT) {
            this.set({ error: `Messages can be at most ${MAX_TEXT} characters.` });
            return false;
        }
        if (hasLink(text)) {
            this.set({ error: LINK_ERROR });
            return false;
        }
        if (this.now() - this.last_sent < SEND_GAP_MS) {
            this.set({ error: 'Slow down a little: one message every 2 seconds.' });
            return false;
        }
        const reply = reply_to
            ? { id: reply_to.id, name: reply_to.name, text: reply_to.text.slice(0, MAX_QUOTE) }
            : undefined;
        this.set({ sending: true, error: null });
        const sent = () => {
            this.last_sent = this.now();
            // The send also cleared "typing" in the database.
            this.typing_sent_at = 0;
            if (this.typing_idle) clearTimeout(this.typing_idle);
        };
        let queued = '';
        const write = this.backend.send({ uid, name, text, color: this.color, ...(reply ? { reply } : {}) }, id => {
            queued = id;
        });
        if (queued) {
            // Shown at once with a clock, like WhatsApp; the tick comes when the server confirms it.
            const id = queued;
            sent();
            this.set({ sending: false, pending: [...this.state.pending, id] });
            write
                .then(() => this.set({ pending: this.state.pending.filter(p => p !== id) }))
                .catch(error =>
                    // Firebase takes a refused message back out of the list by itself.
                    this.set({ pending: this.state.pending.filter(p => p !== id), error: describeError(error) })
                );
            return true;
        }
        try {
            await write;
            sent();
            this.set({ sending: false });
            return true;
        } catch (error) {
            this.set({ sending: false, error: describeError(error) });
            return false;
        }
    }

    /** Changes the text of one of this user's own messages, within EDIT_WINDOW_MS of sending it. */
    async edit(id: string, raw: string): Promise<boolean> {
        const text = raw.trim();
        const message = this.state.messages.find(m => m.id === id);
        if (!message || !this.backend || !text) return false;
        if (!canEdit(message, this.state.uid, this.now())) {
            this.set({ error: 'Messages can only be edited for 15 minutes after sending.' });
            return false;
        }
        if (text === message.text) return true;
        if (text.length > MAX_TEXT) {
            this.set({ error: `Messages can be at most ${MAX_TEXT} characters.` });
            return false;
        }
        if (hasLink(text)) {
            this.set({ error: LINK_ERROR });
            return false;
        }
        try {
            await this.backend.edit(id, text);
            this.set({ error: null });
            return true;
        } catch (error) {
            this.set({ error: describeError(error) });
            return false;
        }
    }

    /** Deletes one of this user's own messages for everyone. */
    async remove(id: string) {
        const message = this.state.messages.find(m => m.id === id);
        if (!message || message.uid !== this.state.uid || !this.backend) return;
        try {
            await this.backend.remove(id);
        } catch (error) {
            this.set({ error: describeError(error) });
        }
    }

    /** "Delete for me": hides any message on this device only; the others still see it. */
    hideForMe(id: string) {
        if (this.hidden.has(id)) return;
        this.hidden.add(id);
        const ids = [...this.hidden].slice(-MAX_HIDDEN);
        this.hidden = new Set(ids);
        storage.set(KEY.hidden, JSON.stringify(ids));
        this.receive(this.all);
    }

    /** A poll vote: 📈 or 📉, and taking back the other one (or this one, voted again). */
    async vote(id: string, kind: 'up' | 'down') {
        const { uid, reactions, status } = this.state;
        if (!this.backend || status !== 'ready' || !this.state.messages.some(m => m.id === id)) return;
        const other = kind === 'up' ? 'down' : 'up';
        const on = !(reactions[id]?.[kind] ?? []).includes(uid);
        try {
            if (on && (reactions[id]?.[other] ?? []).includes(uid)) await this.backend.react(id, other, false);
            await this.backend.react(id, kind, on);
        } catch (error) {
            this.set({ error: describeError(error) });
        }
    }

    /** Adds this user's reaction to a message, or takes it back if they already gave it. */
    async react(id: string, kind: TReactionKind) {
        const { uid, reactions, status } = this.state;
        if (!this.backend || status !== 'ready' || !this.state.messages.some(m => m.id === id)) return;
        const on = !(reactions[id]?.[kind] ?? []).includes(uid);
        try {
            await this.backend.react(id, kind, on);
        } catch (error) {
            this.set({ error: describeError(error) });
        }
    }

    /** Called as this user types: tells the others, at most every TYPING_SEND_MS, and stops after a pause. */
    typingChanged(text: string) {
        if (!text.trim()) {
            this.stopTyping();
            return;
        }
        if (!this.backend || this.state.status !== 'ready' || !this.state.name) return;
        if (this.now() - this.typing_sent_at >= TYPING_SEND_MS) {
            this.typing_sent_at = this.now();
            this.backend.setTyping(this.state.name).catch(() => undefined);
        }
        if (this.typing_idle) clearTimeout(this.typing_idle);
        this.typing_idle = setTimeout(() => this.stopTyping(), TYPING_IDLE_MS);
    }

    stopTyping() {
        if (this.typing_idle) clearTimeout(this.typing_idle);
        this.typing_idle = null;
        if (!this.typing_sent_at) return;
        this.typing_sent_at = 0;
        this.backend?.setTyping(null).catch(() => undefined);
    }

    private receiveTyping(typing: TChatTyping) {
        const at = this.now();
        Object.entries(typing).forEach(([uid, value]) => {
            if (uid === this.state.uid || !value || typeof value.name !== 'string') return;
            const prev = this.typing_seen.get(uid);
            if (!prev || prev.ts !== value.ts) this.typing_seen.set(uid, { name: value.name, ts: value.ts, at });
        });
        [...this.typing_seen.keys()].forEach(uid => {
            if (!typing[uid]) this.typing_seen.delete(uid);
        });
        this.refreshTyping();
    }

    private refreshTyping() {
        if (this.typing_timer) clearTimeout(this.typing_timer);
        this.typing_timer = null;
        const now = this.now();
        const names = [...this.typing_seen.values()].filter(t => now - t.at < TYPING_SHOW_MS).map(t => t.name);
        if (!same(names, this.state.typing)) this.set({ typing: names });
        // "Typing" fades out by itself if the other person's "stopped" never arrives.
        if (names.length) this.typing_timer = setTimeout(() => this.refreshTyping(), 1000);
    }

    /** Loads this user's profile, or makes one the first time they join. */
    private async syncProfile() {
        const { uid, name } = this.state;
        if (!this.backend || !uid || !name) return;
        try {
            const existing = await this.backend.getProfile(uid);
            if (existing && existing.name === name) {
                this.set({ profile: existing });
                return;
            }
            const profile = existing
                ? { ...existing, name }
                : { uid, name, bio: '', market: '', color: colorIndex(uid) };
            await this.backend.saveProfile(profile);
            this.set({ profile: { ...profile, joined: profile.joined ?? this.now() } });
        } catch {
            // Profiles are extra: the chat works without one.
        }
    }

    /** Saves this user's profile. Resolves false (with `error` set) when it can't. */
    async saveProfile(input: TProfileInput): Promise<boolean> {
        const name = cleanName(input.name);
        const bio = input.bio.replace(/\s+/g, ' ').trim();
        const market = input.market.replace(/\s+/g, ' ').trim();
        if (!this.backend || !this.state.uid) return false;
        if (hasLink(name)) {
            this.set({ error: NAME_LINK_ERROR });
            return false;
        }
        if (!isValidName(name)) {
            this.set({ error: `Names need at least ${MIN_NAME} characters.` });
            return false;
        }
        if (bio.length > MAX_BIO || market.length > MAX_MARKET) {
            this.set({ error: `Keep the bio under ${MAX_BIO} and the market under ${MAX_MARKET} characters.` });
            return false;
        }
        if ([name, bio, market].some(hasLink)) {
            this.set({ error: LINK_ERROR });
            return false;
        }
        const color = colorIndex(this.state.uid, input.color);
        try {
            await this.backend.saveProfile({ name, bio, market, color, joined: this.state.profile?.joined });
            storage.set(KEY.name, name);
            this.set({
                name,
                error: null,
                profile: {
                    uid: this.state.uid,
                    name,
                    bio,
                    market,
                    color,
                    joined: this.state.profile?.joined ?? this.now(),
                },
            });
            return true;
        } catch (error) {
            this.set({ error: describeError(error) });
            return false;
        }
    }

    /** Someone's profile, for their profile card. Null if they never made one or it can't be loaded. */
    async loadProfile(uid: string): Promise<TChatProfile | null> {
        if (uid === this.state.uid && this.state.profile) return this.state.profile;
        try {
            return (await this.backend?.getProfile(uid)) ?? null;
        } catch {
            return null;
        }
    }
}

export const socialChat = new SocialChat(() =>
    import(/* webpackChunkName: "social-chat-firebase" */ './firebase-backend').then(m => m.createFirebaseBackend())
);

if (typeof window !== 'undefined') {
    window.addEventListener('online', socialChat.recover);
    window.addEventListener(NETWORK_RESTORED_EVENT, socialChat.recover);
    window.addEventListener(PAGE_WAKE_EVENT, socialChat.recover);
}
