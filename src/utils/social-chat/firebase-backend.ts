// The chat's database: Firebase Anonymous sign-in (one stable id per browser) and the Realtime Database.
//
//   chat/messages/{pushId}  { uid, name, text, ts }   the room, newest HISTORY loaded
//   chat/last/{uid}         ts of that user's last message (the rules use it to limit how often one can post)
//   chat/online/{uid}       true while that user has the chat connected (removed by the server on disconnect)
//
// This module pulls in the Firebase SDK, so it is only loaded (import()) when someone opens the chat.

import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
    Database,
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
import { firebaseConfig } from './firebase-config';
import { HISTORY, TChatBackend, TChatMessage } from './types';

const APP_NAME = 'social-chat';

const appOf = (): FirebaseApp => getApps().find(a => a.name === APP_NAME) ?? initializeApp(firebaseConfig, APP_NAME);

const toMessages = (value: Record<string, Omit<TChatMessage, 'id'>> | null): TChatMessage[] =>
    Object.entries(value ?? {})
        .map(([id, m]) => ({ id, uid: m.uid, name: m.name, text: m.text, ts: m.ts }))
        .filter(m => typeof m.text === 'string' && typeof m.ts === 'number');

export const createFirebaseBackend = (): TChatBackend => {
    let db: Database | null = null;
    let uid = '';
    let stops: Unsubscribe[] = [];

    return {
        async connect({ onMessages, onOnline, onError }) {
            const app = appOf();
            const credential = await signInAnonymously(getAuth(app));
            uid = credential.user.uid;
            db = getDatabase(app);
            const database = db;
            goOnline(database); // after an earlier disconnect()
            const me = ref(database, `chat/online/${uid}`);
            stops = [
                onValue(
                    query(ref(database, 'chat/messages'), orderByKey(), limitToLast(HISTORY)),
                    snap => onMessages(toMessages(snap.val())),
                    onError
                ),
                onValue(ref(database, 'chat/online'), snap => onOnline(snap.size), onError),
                // Presence: mark online on every (re)connect; the server clears it when the connection drops.
                onValue(ref(database, '.info/connected'), snap => {
                    if (snap.val() !== true) return;
                    onDisconnect(me)
                        .remove()
                        .then(() => set(me, true))
                        .catch(onError);
                }),
            ];
            return uid;
        },

        async send({ uid: author, name, text }) {
            if (!db) throw new Error('Chat not connected');
            const id = push(ref(db, 'chat/messages')).key;
            // One write for both, so the rules can check the message against the sender's last post time.
            await update(ref(db, 'chat'), {
                [`messages/${id}`]: { uid: author, name, text, ts: serverTimestamp() },
                [`last/${author}`]: serverTimestamp(),
            });
        },

        async remove(id) {
            if (!db) throw new Error('Chat not connected');
            await remove(ref(db, `chat/messages/${id}`));
        },

        disconnect() {
            stops.forEach(stop => stop());
            stops = [];
            if (db) {
                if (uid) remove(ref(db, `chat/online/${uid}`)).catch(() => undefined);
                goOffline(db);
            }
        },
    };
};
