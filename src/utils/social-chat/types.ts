// The community chat: logged-in users talk in one shared room, stored in the Firebase Realtime Database
// (see firebase-backend.ts and firebase/database.rules.json).

export type TChatMessage = {
    id: string;
    /** Firebase (anonymous) user id of the author. */
    uid: string;
    name: string;
    text: string;
    /** Server time, ms. */
    ts: number;
};

/** What the store needs from the database; the Firebase one is in firebase-backend.ts, tests use a fake. */
export type TChatBackend = {
    /** Signs in and starts listening. Resolves with this device's user id. */
    connect: (handlers: {
        onMessages: (messages: TChatMessage[]) => void;
        onOnline: (count: number) => void;
        onError: (error: unknown) => void;
    }) => Promise<string>;
    send: (message: { uid: string; name: string; text: string }) => Promise<void>;
    remove: (id: string) => Promise<void>;
    disconnect: () => void;
};

export const MAX_TEXT = 500;
export const MIN_NAME = 2;
export const MAX_NAME = 24;
/** Messages loaded and kept: the newest this many. */
export const HISTORY = 100;
/** Minimum time between two messages from one user (the database rules enforce it too). */
export const SEND_GAP_MS = 2000;
