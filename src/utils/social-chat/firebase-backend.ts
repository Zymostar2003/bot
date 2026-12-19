// The chat's database: Firebase Anonymous sign-in (one stable id per browser) and the Realtime Database.
//
//   chat/messages/{pushId}      { uid, name, text, ts, color?, edited?, reply? }   the room, newest HISTORY loaded
//   chat/last/{uid}             ts of that user's last message (the rules use it to limit how often one can post)
//   chat/online/{uid}           true while that user has the chat connected (removed by the server on disconnect)
//   chat/typing/{uid}           { name, ts } while that user types (removed when they stop or disconnect)
//   chat/reactions/{id}/{kind}/{uid}   true: that user reacted to message {id} with {kind}
//   chat/profiles/{uid}         { name, bio, market, color, joined }
//
// The rules (firebase/database.rules.json) check every write: who may write it, lengths, no links, rate limit.
// This module pulls in the Firebase SDK, so it is only loaded (import()) when someone opens the chat.

import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
    Database,
    get,
    getDatabase,
    goOffline,
    goOnline,
    limitToLast,
    onDisconnect,
    onValue,
    orderByKey,
    push,
    query,
    ref,
    remove,
    serverTimestamp,
    set,
    Unsubscribe,
    update,
} from 'firebase/database';
import { NETWORK_RESTORED_EVENT } from '../network-recovery';
import { PAGE_WAKE_EVENT, TPageWake } from '../page-lifecycle';
import { firebaseConfig } from './firebase-config';
import {
    HISTORY,
    REACTIONS,
    TChatBackend,
    TChatMessage,
    TChatProfile,
    TChatReactions,
    TChatReply,
    TChatTyping,
    TReactionKind,
} from './types';

const APP_NAME = 'social-chat';

const appOf = (): FirebaseApp => getApps().find(a => a.name === APP_NAME) ?? initializeApp(firebaseConfig, APP_NAME);

type TStored = Omit<TChatMessage, 'id'>;

const toReply = (reply: unknown): TChatReply | undefined => {
    const r = reply as TChatReply | undefined;
    return r && typeof r.id === 'string' && typeof r.text === 'string'
        ? { id: r.id, name: String(r.name ?? ''), text: r.text }
        : undefined;
};

export const toMessages = (value: Record<string, TStored> | null): TChatMessage[] =>
    Object.entries(value ?? {})
        .filter(([, m]) => m && typeof m.text === 'string' && typeof m.ts === 'number')
        .map(([id, m]) => {
            const message: TChatMessage = { id, uid: m.uid, name: m.name, text: m.text, ts: m.ts };
            if (typeof m.color === 'number') message.color = m.color;
            if (typeof m.edited === 'number') message.edited = m.edited;
            const reply = toReply(m.reply);
            if (reply) message.reply = reply;
            return message;
        });

const KINDS = new Set<string>(REACTIONS.map(r => r.key));

export const toReactions = (value: Record<string, Record<string, Record<string, boolean>>> | null): TChatReactions => {
    const out: TChatReactions = {};
    Object.entries(value ?? {}).forEach(([id, kinds]) => {
        Object.entries(kinds ?? {}).forEach(([kind, users]) => {
            const uids = Object.keys(users ?? {}).filter(uid => users[uid] === true);
            if (!KINDS.has(kind) || !uids.length) return;
            (out[id] ??= {})[kind as TReactionKind] = uids;
        });
    });
    return out;
};

/** Away at least this long (or the network changed meanwhile): the chat's connection is started afresh. */
export const CHAT_RESTART_AWAY_MS = 10000;

/** Whether the chat's connection should be started afresh now. Firebase retries a lost connection by itself, but
 * with gaps that grow to minutes, and it hears the network is back only from the browser's `online` event, which
 * Chrome on Android often does not send (see page-lifecycle.ts). Its connection can also look connected after a
 * Wi-Fi <-> data switch while nothing gets through. */
export const shouldRestartChat = (connected: boolean, wake?: TPageWake) =>
    !connected || (!!wake && (wake.away_ms >= CHAT_RESTART_AWAY_MS || /online|network/.test(wake.reason)));

export const createFirebaseBackend = (): TChatBackend => {
    let db: Database | null = null;
    let uid = '';
    let stops: Unsubscribe[] = [];
    // Firebase's own view of its connection (.info/connected).
    let connected = false;

    // goOffline/goOnline drops the old connection and opens a new one now, without Firebase's retry gaps; the
    // listeners stay and get the latest data once it is up.
    const restart = (wake?: TPageWake) => {
        if (!db || !shouldRestartChat(connected, wake)) return;
        goOffline(db);
        goOnline(db);
    };
    const onWake = (event: Event) => restart((event as CustomEvent<TPageWake>).detail);
    const onBack = () => restart();
    const listen = (on: boolean) => {
        if (typeof window === 'undefined') return;
        window.removeEventListener(PAGE_WAKE_EVENT, onWake);
        window.removeEventListener(NETWORK_RESTORED_EVENT, onBack);
        window.removeEventListener('online', onBack);
        if (!on) return;
        window.addEventListener(PAGE_WAKE_EVENT, onWake);
        window.addEventListener(NETWORK_RESTORED_EVENT, onBack);
        window.addEventListener('online', onBack);
    };

    const database = () => {
        if (!db) throw new Error('Chat not connected');
        return db;
    };

    return {
        async connect({ onMessages, onOnline, onReactions, onTyping, onError }) {
            const app = appOf();
            const credential = await signInAnonymously(getAuth(app));
            uid = credential.user.uid;
            db = getDatabase(app);
            const d = db;
            goOnline(d); // after an earlier disconnect()
            const me = ref(d, `chat/online/${uid}`);
            const typing = ref(d, `chat/typing/${uid}`);
            stops = [
                onValue(
                    query(ref(d, 'chat/messages'), orderByKey(), limitToLast(HISTORY)),
                    snap => onMessages(toMessages(snap.val())),
                    onError
                ),
                onValue(ref(d, 'chat/online'), snap => onOnline(Object.keys(snap.val() ?? {})), onError),
                // Reactions are keyed by message id, so the newest HISTORY of them cover the loaded messages.
                onValue(
                    query(ref(d, 'chat/reactions'), orderByKey(), limitToLast(HISTORY)),
                    snap => onReactions?.(toReactions(snap.val())),
                    onError
                ),
                onValue(ref(d, 'chat/typing'), snap => onTyping?.((snap.val() ?? {}) as TChatTyping), onError),
                // Presence: mark online on every (re)connect; the server clears it, and "typing", when it drops.
                onValue(ref(d, '.info/connected'), snap => {
                    connected = snap.val() === true;
                    if (!connected) return;
                    onDisconnect(typing)
                        .remove()
                        .then(() => onDisconnect(me).remove())
                        .then(() => set(me, true))
                        .catch(onError);
                }),
            ];
            listen(true);
            return uid;
        },

        async send({ uid: author, name, text, color, reply }, onId) {
            const d = database();
            const id = push(ref(d, 'chat/messages')).key as string;
            const message: Record<string, unknown> = { uid: author, name, text, ts: serverTimestamp() };
            if (typeof color === 'number') message.color = color;
            if (reply) message.reply = reply;
            // One write for all three, so the rules can check the message against the sender's last post time.
            const write = update(ref(d, 'chat'), {
                [`messages/${id}`]: message,
                [`last/${author}`]: serverTimestamp(),
                [`typing/${author}`]: null,
            });
            // The message is in the local list now (Firebase shows writes before the server confirms them).
            onId?.(id);
            await write;
        },

        async edit(id, text) {
            await update(ref(database(), `chat/messages/${id}`), { text, edited: serverTimestamp() });
        },

        async remove(id) {
            // Deleted for everyone, with its reactions.
            await update(ref(database(), 'chat'), { [`messages/${id}`]: null, [`reactions/${id}`]: null });
        },

        async react(id, kind, on) {
            const target = ref(database(), `chat/reactions/${id}/${kind}/${uid}`);
            await (on ? set(target, true) : remove(target));
        },

        async setTyping(name) {
            const target = ref(database(), `chat/typing/${uid}`);
            await (name ? set(target, { name, ts: serverTimestamp() }) : remove(target));
        },

        async getProfile(of) {
            const snap = await get(ref(database(), `chat/profiles/${of}`));
            const p = snap.val() as Omit<TChatProfile, 'uid'> | null;
            if (!p || typeof p.name !== 'string') return null;
            return {
                uid: of,
                name: p.name,
                bio: typeof p.bio === 'string' ? p.bio : '',
                market: typeof p.market === 'string' ? p.market : '',
                color: typeof p.color === 'number' ? p.color : 0,
                joined: typeof p.joined === 'number' ? p.joined : undefined,
            };
        },

        async saveProfile({ name, bio, market, color, joined }) {
            await set(ref(database(), `chat/profiles/${uid}`), {
                name,
                bio,
                market,
                color,
                joined: joined ?? serverTimestamp(),
            });
        },

        disconnect() {
            listen(false);
            connected = false;
            stops.forEach(stop => stop());
            stops = [];
            if (db) {
                if (uid) {
                    remove(ref(db, `chat/online/${uid}`)).catch(() => undefined);
                    remove(ref(db, `chat/typing/${uid}`)).catch(() => undefined);
                }
                goOffline(db);
            }
        },
    };
};
