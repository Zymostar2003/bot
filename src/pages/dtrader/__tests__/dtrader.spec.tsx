import { runInAction } from 'mobx';
import { useIsChatBubbleHidden } from '@/components/social-chat/chat-bubble-place';
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { NETWORK_RESTORED_EVENT } from '@/utils/network-recovery';
import { options_account_store } from '@/utils/options-trading/account-store';
import { hasOptionsAccessToken, setOptionsAccessToken } from '@/utils/options-trading/options-auth';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DTrader, {
    getDTraderUrl,
    handleDTraderMessage,
    probeDTrader,
    READY_TIMEOUT_MS,
    RETRY_DELAYS_MS,
} from '../dtrader';

const ORIGIN = 'https://dtrader.example.com';

const message = (data: object, origin = ORIGIN, source: unknown = null) =>
    ({ data, origin, source }) as unknown as MessageEvent;

const renderTab = () =>
    render(
        <StoreProvider mockStore={mockStore(mock_ws as never)}>
            <DTrader />
        </StoreProvider>
    );

describe('DTrader tab', () => {
    // Logging out tells the open tab, so it goes through act like any other update.
    afterEach(() => act(() => setOptionsAccessToken(null)));

    it('accepts only https addresses', () => {
        expect(getDTraderUrl('https://dtrader.example.com')).toBe('https://dtrader.example.com/');
        expect(getDTraderUrl('http://dtrader.example.com')).toBe('');
        expect(getDTraderUrl('javascript:alert(1)')).toBe('');
        expect(getDTraderUrl(undefined)).toBe('');
    });

    it('hides the community chat bubble while it shows: DTrader fills the phone down to its own Buy button', () => {
        const Bubble = () => <p>{useIsChatBubbleHidden() ? 'bubble hidden' : 'bubble shown'}</p>;
        render(<Bubble />);
        const { unmount } = renderTab();
        expect(screen.getByText('bubble hidden')).toBeInTheDocument();
        unmount();
        expect(screen.getByText('bubble shown')).toBeInTheDocument();
    });

    it('says when no DTrader site is configured', () => {
        renderTab();
        expect(screen.getByText('DTrader is not connected yet.')).toBeInTheDocument();
        expect(document.querySelector('iframe')).toBeNull();
    });

    it('keeps DTrader open while the header refreshes the balance after a trade', () => {
        const saved = process.env.DTRADER_URL;
        process.env.DTRADER_URL = ORIGIN;
        setOptionsAccessToken('tok-123', 3600);
        runInAction(() => {
            options_account_store.accounts = [
                { account_id: 'DOT1', currency: 'USD', account_type: 'demo', status: 'active', balance: 9500 },
            ];
            options_account_store.is_loading_accounts = true;
        });
        try {
            renderTab();
            expect(document.querySelector('iframe')).not.toBeNull();
            expect(screen.queryByText('Loading your accounts…')).toBeNull();
        } finally {
            process.env.DTRADER_URL = saved;
            runInAction(() => {
                options_account_store.is_loading_accounts = false;
            });
        }
    });

    it("hands this site's login to DTrader, only at DTrader's origin", () => {
        setOptionsAccessToken('tok-123', 3600);
        const frame = { postMessage: jest.fn() } as unknown as Window;
        const login = jest.fn();
        handleDTraderMessage(message({ type: 'dtrader:ready' }, ORIGIN, frame), {
            origin: ORIGIN,
            frame,
            account_id: 'DOT1',
            is_dark: true,
            login,
        });
        expect(frame.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'dtrader:session', token: 'tok-123', account_id: 'DOT1', dark: true }),
            ORIGIN
        );
        const [{ expires_at }] = (frame.postMessage as jest.Mock).mock.calls[0];
        expect(expires_at).toBeGreaterThan(Date.now());
    });

    it('says there is no login when logged out', () => {
        const frame = { postMessage: jest.fn() } as unknown as Window;
        handleDTraderMessage(message({ type: 'dtrader:ready' }, ORIGIN, frame), {
            origin: ORIGIN,
            frame,
            account_id: 'DOT1',
            login: jest.fn(),
        });
        expect(frame.postMessage).toHaveBeenCalledWith(
            { type: 'dtrader:session', token: null, expires_at: null, account_id: null, dark: false },
            ORIGIN
        );
    });

    it('ignores other sites and other frames', () => {
        setOptionsAccessToken('tok-123', 3600);
        const frame = { postMessage: jest.fn() } as unknown as Window;
        const other = { postMessage: jest.fn() } as unknown as Window;
        const options = { origin: ORIGIN, frame, login: jest.fn() };
        handleDTraderMessage(message({ type: 'dtrader:ready' }, 'https://evil.example.com', frame), options);
        handleDTraderMessage(message({ type: 'dtrader:ready' }, ORIGIN, other), options);
        handleDTraderMessage(message({ type: 'dtrader:logout' }, 'https://evil.example.com', frame), options);
        expect(frame.postMessage).not.toHaveBeenCalled();
        expect(other.postMessage).not.toHaveBeenCalled();
        expect(hasOptionsAccessToken()).toBe(true);
    });

    it("sends DTrader's Log in and Log out to this site's login", () => {
        setOptionsAccessToken('tok-123', 3600);
        const frame = { postMessage: jest.fn() } as unknown as Window;
        const login = jest.fn();
        handleDTraderMessage(message({ type: 'dtrader:login' }, ORIGIN, frame), { origin: ORIGIN, frame, login });
        expect(login).toHaveBeenCalled();
        handleDTraderMessage(message({ type: 'dtrader:logout' }, ORIGIN, frame), { origin: ORIGIN, frame, login });
        expect(hasOptionsAccessToken()).toBe(false);
    });

    it("shows DTrader's balance updates in the site's header", () => {
        const frame = { postMessage: jest.fn() } as unknown as Window;
        const options = { origin: ORIGIN, frame, login: jest.fn() };
        runInAction(() => {
            options_account_store.accounts = [
                { account_id: 'DOT1', currency: 'USD', account_type: 'demo', status: 'active', balance: 9500 },
            ];
        });
        const send = (data: object, origin = ORIGIN) => handleDTraderMessage(message(data, origin, frame), options);

        send({ type: 'dtrader:balance', account_id: 'DOT1', balance: 9490.6 });
        expect(options_account_store.accounts[0].balance).toBe(9490.6);

        send({ type: 'dtrader:balance', account_id: 'DOT1', balance: '1e9' });
        send({ type: 'dtrader:balance', account_id: 'DOT1', balance: 5 }, 'https://evil.example.com');
        expect(options_account_store.accounts[0].balance).toBe(9490.6);
    });

    describe("asking DTrader's server why the frame didn't load", () => {
        const saved_fetch = global.fetch;
        afterEach(() => {
            global.fetch = saved_fetch;
        });
        const answers = (...steps: Array<() => Promise<unknown>>) => {
            const fetch = jest.fn();
            steps.forEach(step => fetch.mockImplementationOnce(step));
            global.fetch = fetch as unknown as typeof global.fetch;
            return fetch;
        };
        const page = (status: number, body: string) => () =>
            Promise.resolve({ ok: status < 300, status, text: () => Promise.resolve(body) });
        const fails = () => Promise.reject(new TypeError('Failed to fetch'));

        it('tells DTrader apart from a security check and an error', async () => {
            answers(page(200, "<script>parent.postMessage({ type: 'dtrader:ready' })</script>"));
            expect((await probeDTrader(ORIGIN)).result).toBe('reachable');
            answers(page(403, '<title>Vercel Security Checkpoint</title>'));
            expect(await probeDTrader(ORIGIN)).toEqual({ result: 'check', detail: 'a security check (HTTP 403)' });
            answers(page(500, 'Internal error'));
            expect(await probeDTrader(ORIGIN)).toEqual({ result: 'refused', detail: 'HTTP 500' });
        });

        it('tells an answer it may not read from no answer at all', async () => {
            const fetch = answers(fails, () => Promise.resolve({ type: 'opaque' }));
            expect((await probeDTrader(ORIGIN)).result).toBe('refused');
            expect(fetch).toHaveBeenLastCalledWith(ORIGIN, expect.objectContaining({ mode: 'no-cors' }));

            answers(fails, fails);
            expect(await probeDTrader(ORIGIN)).toEqual({
                result: 'unreachable',
                detail: 'no answer (Failed to fetch)',
            });
        });
    });

    describe('when DTrader does not load', () => {
        let saved: string | undefined;
        const saved_fetch = global.fetch;
        beforeEach(() => {
            jest.useFakeTimers();
            saved = process.env.DTRADER_URL;
            process.env.DTRADER_URL = ORIGIN;
            // DTrader's server takes its time when the tab asks why (one test has it answer).
            global.fetch = jest.fn(() => new Promise(() => undefined));
        });
        afterEach(() => {
            jest.useRealTimers();
            process.env.DTRADER_URL = saved;
            global.fetch = saved_fetch;
        });

        const frameEl = () => document.querySelector('iframe') as HTMLIFrameElement;
        const sayReady = () =>
            act(() => {
                window.dispatchEvent(
                    new MessageEvent('message', {
                        data: { type: 'dtrader:ready' },
                        origin: ORIGIN,
                        source: frameEl().contentWindow,
                    })
                );
            });
        const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

        it('shows Retry instead of a broken frame, and reloads the frame', () => {
            renderTab();
            wait(READY_TIMEOUT_MS - 1);
            expect(screen.queryByRole('alert')).toBeNull();
            wait(1);
            expect(screen.getByText("DTrader couldn't load. Check your connection.")).toBeInTheDocument();

            const first = frameEl();
            fireEvent.click(screen.getByText('Retry now'));
            expect(frameEl()).not.toBe(first);
            // The message stays up while the new frame loads, and goes once DTrader says it is ready.
            expect(screen.getByRole('alert')).toBeInTheDocument();
            sayReady();
            expect(screen.queryByRole('alert')).toBeNull();
        });

        it('tries again by itself, and when the connection comes back', () => {
            renderTab();
            wait(READY_TIMEOUT_MS);
            const first = frameEl();
            wait(RETRY_DELAYS_MS[0]);
            const second = frameEl();
            expect(second).not.toBe(first);
            act(() => void window.dispatchEvent(new Event('online')));
            expect(frameEl()).not.toBe(second);
        });

        it('stays quiet once DTrader has loaded', () => {
            renderTab();
            sayReady();
            fireEvent.load(frameEl());
            const loaded = frameEl();
            wait(READY_TIMEOUT_MS * 4);
            expect(screen.queryByRole('alert')).toBeNull();
            expect(frameEl()).toBe(loaded);
        });

        it('says why, and offers DTrader on its own', async () => {
            global.fetch = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
            renderTab();
            await act(async () => void jest.advanceTimersByTime(READY_TIMEOUT_MS));
            expect(global.fetch).toHaveBeenCalledWith(`${ORIGIN}/`, expect.objectContaining({ cache: 'no-store' }));
            expect(screen.getByText("No answer from DTrader's site.")).toBeInTheDocument();
            const open = screen.getByText('Open in a new tab').closest('a');
            expect(open).toHaveAttribute('href', `${ORIGIN}/`);
            expect(open).toHaveAttribute('target', '_blank');
        });

        it('leaves a working DTrader alone when the connection comes back', () => {
            renderTab();
            sayReady();
            const loaded = frameEl();
            act(() => void window.dispatchEvent(new Event(NETWORK_RESTORED_EVENT)));
            expect(frameEl()).toBe(loaded);
        });

        it('tries again at once when the connection comes back before DTrader showed', () => {
            renderTab();
            const first = frameEl();
            act(() => void window.dispatchEvent(new Event(NETWORK_RESTORED_EVENT)));
            expect(frameEl()).not.toBe(first);
        });

        it('notices when the frame turns to an error page later', () => {
            renderTab();
            sayReady();
            fireEvent.load(frameEl());
            // DTrader started over by itself, and its page didn't come (Chrome's error page took its place).
            fireEvent.load(frameEl());
            wait(READY_TIMEOUT_MS - 1);
            expect(screen.queryByRole('alert')).toBeNull();
            wait(1);
            expect(screen.getByRole('alert')).toBeInTheDocument();
            // Back online, it isn't left alone now.
            const broken = frameEl();
            act(() => void window.dispatchEvent(new Event(NETWORK_RESTORED_EVENT)));
            expect(frameEl()).not.toBe(broken);
        });
    });
});
