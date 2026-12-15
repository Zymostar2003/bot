// The community chat: logged-in users talk in one shared room, stored in the Firebase Realtime Database
// (see firebase-backend.ts and firebase/database.rules.json).

/** A short quote of the message being answered, kept in the reply so it reads well on its own. */
export type TChatReply = { id: string; name: string; text: string };

export type TChatMessage = {
    id: string;
    /** Firebase (anonymous) user id of the author. */
    uid: string;
    name: string;
    text: string;
    /** Server time, ms. */
    ts: number;
    /** The author's avatar colour (an index into AVATAR_COLORS) when it was sent. */
    color?: number;
    /** Server time of the last edit. */
    edited?: number;
    reply?: TChatReply;
};

export type TChatProfile = {
    uid: string;
    name: string;
    /** A line about the trader, e.g. "Digits trader, likes Over 3". */
    bio: string;
    /** Their favourite market, e.g. "Volatility 75". */
    market: string;
    color: number;
    /** Server time the profile was made. */
    joined?: number;
};

export type TProfileInput = Pick<TChatProfile, 'name' | 'bio' | 'market' | 'color'>;

/** The reactions anyone can add to a message. Keys are what the database stores. */
export const REACTIONS = [
    { key: 'like', emoji: '👍' },
    { key: 'fire', emoji: '🔥' },
    { key: 'up', emoji: '📈' },
    { key: 'down', emoji: '📉' },
    { key: 'laugh', emoji: '😂' },
] as const;
export type TReactionKind = (typeof REACTIONS)[number]['key'];
/** For each message id, for each reaction, the ids of the users who gave it. */
export type TChatReactions = Record<string, Partial<Record<TReactionKind, string[]>>>;

/** Users typing right now: user id -> their name and the server time of their last key press. */
export type TChatTyping = Record<string, { name: string; ts: number }>;

/** What the store needs from the database; the Firebase one is in firebase-backend.ts, tests use a fake. */
export type TChatBackend = {
    /** Signs in and starts listening. Resolves with this device's user id. */
    connect: (handlers: {
        onMessages: (messages: TChatMessage[]) => void;
        /** The ids of the users with the chat connected right now. */
        onOnline: (uids: string[]) => void;
        onReactions?: (reactions: TChatReactions) => void;
        onTyping?: (typing: TChatTyping) => void;
        onError: (error: unknown) => void;
    }) => Promise<string>;
    /**
     * Posts a message. `onId` gets the new message's id as soon as the write is queued (it shows at once);
     * the promise settles when the server has it.
     */
    send: (
        message: { uid: string; name: string; text: string; color?: number; reply?: TChatReply },
        onId?: (id: string) => void
    ) => Promise<void>;
    edit: (id: string, text: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
    react: (id: string, kind: TReactionKind, on: boolean) => Promise<void>;
    setTyping: (name: string | null) => Promise<void>;
    getProfile: (uid: string) => Promise<TChatProfile | null>;
    saveProfile: (profile: TProfileInput & { joined?: number }) => Promise<void>;
    disconnect: () => void;
};

export const MAX_TEXT = 500;
export const MIN_NAME = 2;
export const MAX_NAME = 24;
export const MAX_BIO = 120;
export const MAX_MARKET = 30;
/** How much of the answered message a reply quotes. */
export const MAX_QUOTE = 120;
/** Messages loaded and kept: the newest this many. */
export const HISTORY = 100;
/** Minimum time between two messages from one user (the database rules enforce it too). */
export const SEND_GAP_MS = 2000;
/** A message can be edited for this long after it was sent (the database rules enforce it too). */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
/** "Typing…" is sent at most this often while someone types, and shown for TYPING_SHOW_MS after the last one. */
export const TYPING_SEND_MS = 3000;
export const TYPING_SHOW_MS = 6000;
/** Typing stops being shown this long after the last key press. */
export const TYPING_IDLE_MS = 5000;

/** Avatar colours; a profile stores the index. */
export const AVATAR_COLORS = ['#2563eb', '#16a34a', '#db2777', '#ea580c', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626'];

/**
 * Links are not allowed in the chat (scams and spam). The database rules hold the same two patterns, so a link is
 * refused even if someone bypasses the app. They match web addresses, "www.", t.me / wa.me, and name.tld followed
 * by more text or at the very end. Two patterns because the database's regular expressions allow "$" only at the end.
 */
export const LINK_PATTERNS = [
    /(https?:|ftp:|www\.|t\.me\/|wa\.me|[a-z0-9-]\.(com|net|org|io|co|ke|me|ly|xyz|app|link|info|biz|site|online|top|ru|cn|tk|gg|to|live|click|shop|store|vip|pro|club)\W)/i,
    /[a-z0-9-]\.(com|net|org|io|co|ke|me|ly|xyz|app|link|info|biz|site|online|top|ru|cn|tk|gg|to|live|click|shop|store|vip|pro|club)$/i,
];

export const hasLink = (text: string) => LINK_PATTERNS.some(pattern => pattern.test(text));
