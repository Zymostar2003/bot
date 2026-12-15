import { cleanName, describeError, SocialChat } from '../chat-store';
import { TChatBackend, TChatMessage } from '../types';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const fakeBackend = (uid = 'me') => {
    const handlers: Parameters<TChatBackend['connect']>[0][] = [];
    const sent: { uid: string; name: string; text: string }[] = [];
    const removed: string[] = [];
    const backend: TChatBackend & { disconnected: number } = {
        disconnected: 0,
        connect: jest.fn(async h => {
            handlers.push(h);
            return uid;
        }),
        send: jest.fn(async m => {
            sent.push(m);
        }),
        remove: jest.fn(async id => {
            removed.push(id);
        }),
        disconnect: () => {
            backend.disconnected += 1;
        },
    };
    const push = (messages: TChatMessage[]) => handlers.at(-1)!.onMessages(messages);
    return { backend, sent, removed, push, handlers };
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
        expect(sent).toEqual([{ uid: 'me', name: 'Ann Trader', text: 'hello' }]);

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
});
