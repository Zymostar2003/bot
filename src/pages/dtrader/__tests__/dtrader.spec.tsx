import { runInAction } from 'mobx';
import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { options_account_store } from '@/utils/options-trading/account-store';
import { hasOptionsAccessToken, setOptionsAccessToken } from '@/utils/options-trading/options-auth';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DTrader, { getDTraderUrl, handleDTraderMessage, READY_TIMEOUT_MS, RETRY_DELAYS_MS } from '../dtrader';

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
    afterEach(() => setOptionsAccessToken(null));

    it('accepts only https addresses', () => {
        expect(getDTraderUrl('https://dtrader.example.com')).toBe('https://dtrader.example.com/');
        expect(getDTraderUrl('http://dtrader.example.com')).toBe('');
        expect(getDTraderUrl('javascript:alert(1)')).toBe('');
        expect(getDTraderUrl(undefined)).toBe('');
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

    describe('when DTrader does not load', () => {
        let saved: string | undefined;
        beforeEach(() => {
            jest.useFakeTimers();
            saved = process.env.DTRADER_URL;
            process.env.DTRADER_URL = ORIGIN;
        });
        afterEach(() => {
            jest.useRealTimers();
            process.env.DTRADER_URL = saved;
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
            const loaded = frameEl();
            wait(READY_TIMEOUT_MS * 4);
            expect(screen.queryByRole('alert')).toBeNull();
            expect(frameEl()).toBe(loaded);
        });
    });
});
