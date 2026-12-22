import { canEdit, cleanName, colorIndex, describeError, initials, refusedSavedName, SocialChat } from '../chat-store';
import { hasLink, LINK_PATTERNS, TChatBackend, TChatMessage, TChatProfile } from '../types';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const fakeBackend = (uid = 'me') => {
    const handlers: Parameters<TChatBackend['connect']>[0][] = [];
    const sent: Parameters<TChatBackend['send']>[0][] = [];
    const removed: string[] = [];
    const edits: [string, string][] = [];
    const reacts: [string, string, boolean][] = [];
    const typing: (string | null)[] = [];
    const profiles: Record<string, TChatProfile> = {};
    const backend: TChatBackend & { disconnected: number } = {
        disconnected: 0,
        connect: jest.fn(async h => {
            handlers.push(h);
            return uid;
        }),
        send: jest.fn(async m => {
            sent.push(m);
        }),
        edit: jest.fn(async (id, text) => {
            edits.push([id, text]);
        }),
        remove: jest.fn(async id => {
            removed.push(id);
        }),
        react: jest.fn(async (id, kind, on) => {
            reacts.push([id, kind, on]);
        }),
        setTyping: jest.fn(async name => {
            typing.push(name);
        }),
        getProfile: jest.fn(async of => profiles[of] ?? null),
        saveProfile: jest.fn(async p => {
            profiles[uid] = { uid, ...p, joined: p.joined ?? 1 };
        }),
        disconnect: () => {
            backend.disconnected += 1;
        },
    };
    const push = (messages: TChatMessage[]) => handlers.at(-1)!.onMessages(messages);
    return { backend, sent, removed, edits, reacts, typing, profiles, push, handlers };
};

const msg = (id: string, uid: string, ts: number, text = 'hi'): TChatMessage => ({ id, uid, name: uid, text, ts });

describe('SocialChat', () => {
    beforeEach(() => localStorage.clear());

    it('is only for logged-in users and loads the database the first time it is opened', async () => {
        const { backend } = fakeBackend();
        const load = jest.fn(async () => backend);
        const chat = new SocialChat(load);
        chat.openChat();
        expect(chat.get().open).toBe(false);
        chat.setLoggedIn(true, 'Ann');
        expect(load).not.toHaveBeenCalled();
        chat.openChat();
        await flush();
        expect(load).toHaveBeenCalledTimes(1);
        expect(chat.get()).toMatchObject({ open: true, status: 'ready', uid: 'me', suggested_name: 'Ann' });
    });

    it('never loads or connects the database during the debug test without the chat', async () => {
        sessionStorage.setItem('debug_console', '1');
        sessionStorage.setItem('debug_chat_off', '1');
        jest.resetModules();
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { SocialChat: FreshChat } = require('../chat-store');
        localStorage.setItem('social_chat_joined', '1');
        const load = jest.fn(async () => fakeBackend().backend);
        const chat = new FreshChat(load);
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        expect(load).not.toHaveBeenCalled();
        expect(chat.get().status).toBe('error');
        sessionStorage.clear();
    });

    it('reconnects in the background on a later visit, once the user has joined before', async () => {
        localStorage.setItem('social_chat_joined', '1');
        const { backend } = fakeBackend();
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        await flush();
        expect(chat.get().status).toBe('ready');
        expect(chat.get().open).toBe(false);
    });

    it('needs a name before sending, and sends as this user', async () => {
        const { backend, sent } = fakeBackend();
        let t = 10_000;
        const chat = new SocialChat(
            async () => backend,
            () => t
        );
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        expect(await chat.send('hello')).toBe(false);
        expect(chat.setName(' a ')).toBe(false);
        expect(chat.setName('  Ann   Trader ')).toBe(true);
        expect(localStorage.getItem('social_chat_name')).toBe('Ann Trader');
        expect(await chat.send('  hello  ')).toBe(true);
        expect(sent).toEqual([{ uid: 'me', name: 'Ann Trader', text: 'hello', color: colorIndex('me') }]);

        // One message every 2 seconds.
        t += 500;
        expect(await chat.send('again')).toBe(false);
        expect(chat.get().error).toMatch(/Slow down/);
        t += 2000;
        expect(await chat.send('again')).toBe(true);
        expect(await chat.send('x'.repeat(501))).toBe(false);
        expect(chat.get().error).toMatch(/500 characters/);
    });

    it('counts unread messages from others while closed and clears them on open', async () => {
        const { backend, push } = fakeBackend();
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        push([msg('a', 'bob', 100)]);
        chat.closeChat();
        push([msg('a', 'bob', 100), msg('b', 'me', 200), msg('c', 'bob', 300), msg('d', 'eve', 400)]);
        expect(chat.get().unread).toBe(2);
        chat.openChat();
        expect(chat.get().unread).toBe(0);
        expect(chat.get().messages.map(m => m.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('deletes only its own messages', async () => {
        const { backend, push, removed } = fakeBackend();
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        push([msg('a', 'bob', 100), msg('b', 'me', 200)]);
        await chat.remove('a');
        await chat.remove('b');
        expect(removed).toEqual(['b']);
    });

    it('disconnects and forgets the room on logout, keeping the name', async () => {
        const { backend, push } = fakeBackend();
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        chat.setName('Ann');
        chat.openChat();
        await flush();
        push([msg('a', 'bob', 100)]);
        chat.setLoggedIn(false);
        expect(backend.disconnected).toBe(1);
        expect(chat.get()).toMatchObject({ logged_in: false, open: false, messages: [], status: 'idle', name: 'Ann' });
    });

    it('explains a failed connection and can retry', async () => {
        const { backend } = fakeBackend();
        const connect = backend.connect as jest.Mock;
        connect.mockRejectedValueOnce({ code: 'auth/admin-restricted-operation' });
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        expect(chat.get().status).toBe('error');
        expect(chat.get().error).toMatch(/enable Anonymous sign-in/);
        chat.retry();
        await flush();
        expect(chat.get()).toMatchObject({ status: 'ready', error: null });
    });

    it('tries a failed connection again by itself when the network is back, and only then', async () => {
        const { backend } = fakeBackend();
        const connect = backend.connect as jest.Mock;
        const load = jest.fn(async () => backend);
        const chat = new SocialChat(load);
        chat.setLoggedIn(true);
        // Working: nothing to do.
        chat.openChat();
        await flush();
        chat.recover();
        await flush();
        expect(connect).toHaveBeenCalledTimes(1);

        // Signing in failed while the Wi-Fi was off (e.g. right after a refresh).
        chat.setLoggedIn(false);
        chat.setLoggedIn(true);
        connect.mockRejectedValueOnce({ code: 'auth/network-request-failed' });
        chat.openChat();
        await flush();
        expect(chat.get().status).toBe('error');
        chat.recover();
        await flush();
        expect(chat.get()).toMatchObject({ status: 'ready', error: null });
        expect(connect).toHaveBeenCalledTimes(3);
    });
});

describe('chat helpers', () => {
    it('tidies names', () => {
        expect(cleanName('  Big\n  Trader\u0007 ')).toBe('Big Trader');
        expect(cleanName('x'.repeat(40))).toHaveLength(24);
    });

    it('turns Firebase errors into plain words', () => {
        expect(describeError(new Error('PERMISSION_DENIED: Permission denied'))).toMatch(/rules/);
        expect(describeError({ code: 'auth/network-request-failed' })).toMatch(/connection/);
    });

    it('names Firebase setup problems and shows the code', () => {
        const not_set_up = describeError({ code: 'auth/configuration-not-found', message: 'Firebase: Error' });
        expect(not_set_up).toMatch(/Get started/);
        expect(not_set_up).toMatch(/\(auth\/configuration-not-found\)$/);
        expect(describeError(new Error('Firebase: Error (auth/requests-from-referer-are-blocked).'))).toMatch(
            /site's address.*\(auth\/requests-from-referer-are-blocked\)/
        );
        expect(describeError(new Error('PERMISSION_DENIED: Permission denied'))).toMatch(/\(PERMISSION_DENIED\)$/);
        expect(describeError({ code: 'auth/internal-error' })).toBe(
            'Something went wrong with the chat. Try again. (auth/internal-error)'
        );
        expect(describeError('boom')).toBe('Something went wrong with the chat. Try again.');
    });

    const ready = async (t = { now: 100_000 }) => {
        const fake = fakeBackend();
        const chat = new SocialChat(
            async () => fake.backend,
            () => t.now
        );
        chat.setLoggedIn(true);
        chat.setName('Ann');
        chat.openChat();
        await flush();
        return { ...fake, chat, t };
    };

    it('refuses links in messages, edits and profiles', async () => {
        const { chat, sent, edits, push } = await ready();
        for (const text of ['see https://x.io', 'www.scam.net', 'join t.me/group', 'free.money.com now', 'scam.ke']) {
            expect(await chat.send(text)).toBe(false);
            expect(chat.get().error).toBe("Links aren't allowed in the chat.");
        }
        expect(sent).toEqual([]);
        push([msg('m', 'me', 99_000)]);
        expect(await chat.edit('m', 'go to bit.ly/x')).toBe(false);
        expect(edits).toEqual([]);
        expect(await chat.saveProfile({ name: 'Ann', bio: 'my site: ann.com', market: '', color: 0 })).toBe(false);
        // Ordinary trading talk is fine.
        expect(hasLink('Over 3 on V75. Then R_100 rise, 1.5 stake')).toBe(false);
        expect(hasLink('done.Next trade')).toBe(false);
    });

    it('edits only its own messages, and only for 15 minutes', async () => {
        const { chat, edits, push, t } = await ready();
        push([msg('a', 'bob', 99_000), msg('b', 'me', 99_000, 'old')]);
        expect(await chat.edit('a', 'hacked')).toBe(false);
        expect(await chat.edit('b', '  new  ')).toBe(true);
        expect(edits).toEqual([['b', 'new']]);
        t.now += 15 * 60 * 1000;
        expect(canEdit(chat.get().messages[1], 'me', t.now)).toBe(false);
        expect(await chat.edit('b', 'later')).toBe(false);
        expect(chat.get().error).toMatch(/15 minutes/);
    });

    it('sends replies with a short quote of the message answered', async () => {
        const { chat, sent, push } = await ready();
        const original = msg('a', 'bob', 99_000, 'x'.repeat(300));
        push([original]);
        expect(await chat.send('agreed', original)).toBe(true);
        expect(sent[0].reply).toEqual({ id: 'a', name: 'bob', text: 'x'.repeat(120) });
    });

    it('toggles its own reactions', async () => {
        const { chat, reacts, push, handlers } = await ready();
        push([msg('a', 'bob', 99_000)]);
        await chat.react('a', 'fire');
        handlers.at(-1)!.onReactions?.({ a: { fire: ['me', 'bob'] } });
        await chat.react('a', 'fire');
        await chat.react('missing', 'up');
        expect(reacts).toEqual([
            ['a', 'fire', true],
            ['a', 'fire', false],
        ]);
    });

    it('says when it is typing, at most every 3 seconds, and stops after a pause or on send', async () => {
        jest.useFakeTimers();
        try {
            const t = { now: 100_000 };
            const fake = fakeBackend();
            const chat = new SocialChat(
                async () => fake.backend,
                () => t.now
            );
            chat.setLoggedIn(true);
            chat.setName('Ann');
            chat.openChat();
            await jest.runOnlyPendingTimersAsync();
            chat.typingChanged('h');
            t.now += 1000;
            chat.typingChanged('he');
            t.now += 3000;
            chat.typingChanged('hel');
            expect(fake.typing).toEqual(['Ann', 'Ann']);
            jest.advanceTimersByTime(5000);
            expect(fake.typing).toEqual(['Ann', 'Ann', null]);
            chat.typingChanged('again');
            chat.typingChanged('');
            expect(fake.typing).toEqual(['Ann', 'Ann', null, 'Ann', null]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows who else is typing and drops them after a few seconds of silence', async () => {
        jest.useFakeTimers();
        try {
            const t = { now: 100_000 };
            const fake = fakeBackend();
            const chat = new SocialChat(
                async () => fake.backend,
                () => t.now
            );
            chat.setLoggedIn(true);
            chat.openChat();
            await jest.runOnlyPendingTimersAsync();
            const onTyping = fake.handlers.at(-1)!.onTyping!;
            onTyping({ me: { name: 'Ann', ts: 1 }, bob: { name: 'Bob', ts: 1 }, eve: { name: 'Eve', ts: 1 } });
            expect(chat.get().typing).toEqual(['Bob', 'Eve']);
            onTyping({ bob: { name: 'Bob', ts: 1 } });
            expect(chat.get().typing).toEqual(['Bob']);
            t.now += 7000;
            jest.advanceTimersByTime(1000);
            expect(chat.get().typing).toEqual([]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('makes a profile on joining and saves changes to it', async () => {
        const { chat, profiles } = await ready();
        await flush();
        expect(profiles.me).toMatchObject({ name: 'Ann', bio: '', market: '', color: colorIndex('me') });
        expect(chat.get().profile?.name).toBe('Ann');
        expect(
            await chat.saveProfile({ name: ' Ann  T ', bio: ' Digits,  Over 3 ', market: 'Volatility 75', color: 4 })
        ).toBe(true);
        expect(profiles.me).toMatchObject({ name: 'Ann T', bio: 'Digits, Over 3', market: 'Volatility 75', color: 4 });
        expect(chat.get()).toMatchObject({ name: 'Ann T', profile: { color: 4 } });
        expect(chat.color).toBe(4);
        expect(await chat.loadProfile('nobody')).toBeNull();
    });

    it('draws avatars from the name and a colour that stays the same per user', () => {
        expect(initials('ann trader pro')).toBe('AT');
        expect(initials('bob')).toBe('B');
        expect(initials('')).toBe('?');
        expect(colorIndex('abc')).toBe(colorIndex('abc'));
        expect(colorIndex('abc', 3)).toBe(3);
        expect(colorIndex('abc', 99)).toBe(colorIndex('abc'));
    });

    it('blocks links in the database rules with the same pattern as the app', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const strings = (node: unknown): string[] =>
            typeof node === 'string' ? [node] : Object.values(node ?? {}).flatMap(strings);
        const rules = strings(require('../../../../firebase/database.rules.json'));
        const uses = rules.filter(rule =>
            LINK_PATTERNS.every(pattern => rule.includes(`matches(/${pattern.source}/i)`))
        ).length;
        // text, reply text, the message name, and the profile's name, bio and market
        expect(uses).toBe(6);
    });

    it('refuses web-address names, including one saved by an earlier version', async () => {
        localStorage.setItem('social_chat_name', 'Profits.co.ke');
        expect(refusedSavedName()).toBe('Profits.co.ke');
        const fake = fakeBackend();
        const chat = new SocialChat(async () => fake.backend);
        expect(chat.get().name).toBe('');
        chat.setLoggedIn(true);
        chat.openChat();
        await flush();
        expect(chat.setName('profits.co.ke')).toBe(false);
        expect(chat.get().error).toMatch(/web address/);
        expect(chat.setName('Profits KE')).toBe(true);
        expect(refusedSavedName()).toBe('');
        expect(await chat.send('Yes')).toBe(true);
    });

    it('sounds for new messages while the chat is closed, louder for a mention, never when muted', async () => {
        localStorage.clear();
        localStorage.setItem('social_chat_name', 'Ann');
        const { backend, push } = fakeBackend();
        const alert = jest.fn();
        const chat = new SocialChat(async () => backend, undefined, alert);
        chat.setLoggedIn(true);
        await chat.connect();
        // The history that arrives first is not news.
        push([msg('a', 'bob', 1)]);
        expect(alert).not.toHaveBeenCalled();
        push([msg('a', 'bob', 1), msg('b', 'bob', 2, 'hey @Ann look')]);
        expect(alert).toHaveBeenLastCalledWith(true);
        expect(chat.get()).toMatchObject({ unread: 2, mentions: 1 });
        // Own messages make no sound.
        push([msg('a', 'bob', 1), msg('b', 'bob', 2), msg('c', 'me', 3)]);
        expect(alert).toHaveBeenCalledTimes(1);
        chat.toggleMute();
        expect(localStorage.getItem('social_chat_muted')).toBe('1');
        push([msg('d', 'bob', 4)]);
        expect(alert).toHaveBeenCalledTimes(1);
        chat.toggleMute();
        push([msg('d', 'bob', 4), msg('e', 'bob', 5)]);
        expect(alert).toHaveBeenLastCalledWith(false);
        // Open: no sound, and the badge clears.
        chat.openChat();
        push([msg('e', 'bob', 5), msg('f', 'bob', 6)]);
        expect(alert).toHaveBeenCalledTimes(2);
        expect(chat.get()).toMatchObject({ unread: 0, mentions: 0 });
    });

    it('lets each user vote once on a poll: 📈 or 📉', async () => {
        localStorage.clear();
        const { backend, push, reacts, handlers } = fakeBackend();
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        await chat.connect();
        push([msg('p', 'bob', 1, '🗳️ Poll: V75?')]);
        await chat.vote('p', 'up');
        expect(reacts).toEqual([['p', 'up', true]]);
        handlers[0].onReactions?.({ p: { up: ['me'] } });
        await chat.vote('p', 'down');
        expect(reacts.slice(1)).toEqual([
            ['p', 'up', false],
            ['p', 'down', true],
        ]);
        handlers[0].onReactions?.({ p: { down: ['me'] } });
        await chat.vote('p', 'down');
        expect(reacts.at(-1)).toEqual(['p', 'down', false]);
    });

    it('shows a sent message at once with a clock, then a tick when the server has it', async () => {
        localStorage.clear();
        localStorage.setItem('social_chat_name', 'Ann');
        const { backend } = fakeBackend();
        let confirm: () => void = () => undefined;
        backend.send = jest.fn((_message, onId) => {
            onId?.('m1');
            return new Promise<void>(resolve => {
                confirm = resolve;
            });
        });
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        await chat.connect();
        expect(await chat.send('Rise on V75')).toBe(true);
        expect(chat.get()).toMatchObject({ pending: ['m1'], sending: false });
        confirm();
        await flush();
        expect(chat.get().pending).toEqual([]);
    });

    it('takes the clock away and explains when the server refuses a message', async () => {
        localStorage.clear();
        localStorage.setItem('social_chat_name', 'Ann');
        const { backend } = fakeBackend();
        backend.send = jest.fn((_message, onId) => {
            onId?.('m1');
            return Promise.reject(Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED' }));
        });
        const chat = new SocialChat(async () => backend);
        chat.setLoggedIn(true);
        await chat.connect();
        await chat.send('Rise on V75');
        await flush();
        expect(chat.get().pending).toEqual([]);
        expect(chat.get().error).toBeTruthy();
    });
});
