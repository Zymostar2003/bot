import { BehaviorSubject } from 'rxjs';
import {
    BLIP_MS,
    checkConnection,
    CLOSED_GRACE_MS,
    dismissNetworkRestored,
    getNetworkState,
    HEARTBEAT_URL,
    isNetworkReloadPending,
    NETWORK_RESTORED_EVENT,
    onNetworkRestored,
    onNetworkStateChange,
    POLL_MS,
    RELOAD_GAP_MS,
    reportConnectionProblem,
    requestNetworkRefresh,
    SOCKET_CHECK_MS,
    startNetworkRecovery,
    TNetworkRecoveryOptions,
    VERIFY_MS,
} from '../network-recovery';

const setNavigatorOnline = (online: boolean) =>
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });

const fireBrowserEvent = (online: boolean) => {
    setNavigatorOnline(online);
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
};

describe('network recovery', () => {
    let stop: () => void = () => undefined;
    let net: { up: boolean };
    let heartbeat: jest.Mock<Promise<boolean>, []>;
    let reload: jest.Mock;
    let reconnect: jest.Mock;
    let socket: BehaviorSubject<string>;

    const start = (options: Partial<TNetworkRecoveryOptions> = {}) => {
        stop = startNetworkRecovery({
            isBusy: () => false,
            reload,
            reconnect,
            heartbeat,
            connection_status: socket,
            ...options,
        });
    };

    beforeEach(() => {
        jest.useFakeTimers();
        window.sessionStorage.clear();
        setNavigatorOnline(true);
        net = { up: true };
        heartbeat = jest.fn(() => Promise.resolve(net.up));
        reload = jest.fn();
        reconnect = jest.fn();
        socket = new BehaviorSubject('opened');
    });

    afterEach(() => {
        stop();
        jest.useRealTimers();
    });

    /** Connections were renewed in place: sockets told to reconnect, tabs told, no refresh. */
    const expectRenewed = (times = 1) => {
        expect(reconnect).toHaveBeenCalledTimes(times);
        expect(reload).not.toHaveBeenCalled();
        expect(getNetworkState()).toBe('online');
    };

    it('renews the connections in place once the connection is back, like DTrader (phone never reports offline)', async () => {
        const restored = jest.fn();
        const off = onNetworkRestored(restored);
        start();
        // Mobile data on but no internet: no offline event, the market socket just closes.
        net.up = false;
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        expect(heartbeat).toHaveBeenCalledTimes(1);
        expect(getNetworkState()).toBe('offline');

        await jest.advanceTimersByTimeAsync(POLL_MS * 3);
        expect(reconnect).not.toHaveBeenCalled();

        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expectRenewed();
        expect(restored).toHaveBeenCalledTimes(1);
        socket.next('opened');
        await jest.advanceTimersByTimeAsync(VERIFY_MS * 2);
        expect(reload).not.toHaveBeenCalled();
        off();
    });

    it('refreshes the page when the market socket has not reopened soon after the return', async () => {
        start();
        net.up = false;
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expectRenewed();
        await jest.advanceTimersByTimeAsync(VERIFY_MS - 1);
        expect(reload).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('renews after the browser reports offline and the server answers again', async () => {
        start();
        net.up = false;
        fireBrowserEvent(false);
        expect(getNetworkState()).toBe('offline');
        socket.next('closed');

        // The online event alone is not trusted: the server must answer first.
        fireBrowserEvent(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(reconnect).not.toHaveBeenCalled();

        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expectRenewed();
    });

    it('checks at once when the online event comes', async () => {
        start();
        net.up = false;
        fireBrowserEvent(false);
        socket.next('closed');
        net.up = true;
        fireBrowserEvent(true);
        await jest.advanceTimersByTimeAsync(0);
        expectRenewed();
    });

    it('refreshes at once when live data stays stale after reconnecting', async () => {
        start();
        expect(requestNetworkRefresh()).toBe(true);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does not ask the server when the socket reopens within the grace time', async () => {
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS / 2);
        socket.next('opened');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS * 2);
        expect(heartbeat).not.toHaveBeenCalled();
        expect(getNetworkState()).toBe('online');
    });

    it('leaves the page alone when only the market socket is down', async () => {
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        expect(heartbeat).toHaveBeenCalledTimes(1);
        expect(getNetworkState()).toBe('online');

        // It looks again later in case the connection drops while the socket is down.
        net.up = false;
        await jest.advanceTimersByTimeAsync(SOCKET_CHECK_MS);
        expect(getNetworkState()).toBe('offline');
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expectRenewed();
    });

    it('renews once a socket that stayed closed reopens, though the server answered (Wi-Fi to mobile data)', async () => {
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        expect(heartbeat).toHaveBeenCalledTimes(1);
        expect(reconnect).not.toHaveBeenCalled();
        socket.next('opened');
        expectRenewed();
        await jest.advanceTimersByTimeAsync(VERIFY_MS);
        expect(reload).not.toHaveBeenCalled();
    });

    it('renews as soon as the socket reopens, even while the server is still being asked', async () => {
        let answer: (value: boolean) => void = () => undefined;
        heartbeat.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        socket.next('opened');
        expectRenewed();
        answer(true);
        await jest.advanceTimersByTimeAsync(SOCKET_CHECK_MS);
        expectRenewed();
    });

    it('does not refresh when the socket reopens within the grace time', async () => {
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS - 100);
        socket.next('opened');
        await jest.advanceTimersByTimeAsync(SOCKET_CHECK_MS);
        expect(reload).not.toHaveBeenCalled();
    });

    it('does not refresh after a short drop that broke nothing', async () => {
        start();
        net.up = false;
        fireBrowserEvent(false);
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expect(BLIP_MS).toBeGreaterThan(POLL_MS);
        expect(reload).not.toHaveBeenCalled();
        expect(getNetworkState()).toBe('online');
    });

    it('renews after a long drop even if the socket never noticed', async () => {
        start();
        net.up = false;
        fireBrowserEvent(false);
        await jest.advanceTimersByTimeAsync(BLIP_MS + POLL_MS);
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expectRenewed();
        await jest.advanceTimersByTimeAsync(VERIFY_MS);
        expect(reload).not.toHaveBeenCalled();
    });

    it('keeps a running bot going: no refresh, sockets reconnect, tabs are told, banner state', async () => {
        const restored = jest.fn();
        const off = onNetworkRestored(restored);
        start({ isBusy: () => true });
        net.up = false;
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expect(reload).not.toHaveBeenCalled();
        expect(reconnect).toHaveBeenCalledTimes(1);
        expect(restored).toHaveBeenCalledTimes(1);
        expect(getNetworkState()).toBe('restored');
        expect(NETWORK_RESTORED_EVENT).toBe('app:network-restored');
        off();
    });

    it('keeps renewing in place for a flapping connection, without refreshing', async () => {
        start();
        for (let round = 1; round <= 3; round++) {
            net.up = false;
            socket.next('closed');
            await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
            net.up = true;
            await jest.advanceTimersByTimeAsync(POLL_MS);
            socket.next('opened');
            expectRenewed(round);
        }
        await jest.advanceTimersByTimeAsync(VERIFY_MS);
        expect(reload).not.toHaveBeenCalled();
    });

    describe('a refresh too soon after the last one', () => {
        // The socket never reopens, so renewing in place fails and the page needs a refresh each time.
        const dropAndReturn = async () => {
            net.up = false;
            socket.next('closed');
            await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
            net.up = true;
            await jest.advanceTimersByTimeAsync(POLL_MS);
            await jest.advanceTimersByTimeAsync(VERIFY_MS);
        };

        it('puts the refresh off until the gap is over instead of dropping it', async () => {
            start();
            await dropAndReturn();
            expect(reload).toHaveBeenCalledTimes(1);
            await dropAndReturn();
            expect(reload).toHaveBeenCalledTimes(1);
            expect(getNetworkState()).toBe('restored');
            expect(isNetworkReloadPending()).toBe(true);

            await jest.advanceTimersByTimeAsync(RELOAD_GAP_MS);
            expect(reload).toHaveBeenCalledTimes(2);
            expect(getNetworkState()).toBe('online');
            expect(isNetworkReloadPending()).toBe(false);
        });

        it('forgets the planned refresh when the connection drops again', async () => {
            start();
            await dropAndReturn();
            await dropAndReturn();
            net.up = false;
            fireBrowserEvent(false);
            expect(isNetworkReloadPending()).toBe(false);
            await jest.advanceTimersByTimeAsync(RELOAD_GAP_MS);
            expect(reload).toHaveBeenCalledTimes(1);
            expect(getNetworkState()).toBe('offline');
        });

        it('forgets the planned refresh when the banner is closed', async () => {
            start();
            await dropAndReturn();
            await dropAndReturn();
            dismissNetworkRestored();
            expect(getNetworkState()).toBe('online');
            await jest.advanceTimersByTimeAsync(RELOAD_GAP_MS);
            expect(reload).toHaveBeenCalledTimes(1);
        });

        it('never plans one while a bot runs', async () => {
            let busy = false;
            start({ isBusy: () => busy });
            await dropAndReturn();
            busy = true;
            await dropAndReturn();
            expect(getNetworkState()).toBe('restored');
            expect(isNetworkReloadPending()).toBe(false);
            await jest.advanceTimersByTimeAsync(RELOAD_GAP_MS);
            expect(reload).toHaveBeenCalledTimes(1);
        });
    });

    it('refreshes after a failed code chunk once the connection is back, even after a short drop', async () => {
        start();
        net.up = false;
        expect(reportConnectionProblem(true)).toBe(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(getNetworkState()).toBe('offline');
        net.up = true;
        await jest.advanceTimersByTimeAsync(POLL_MS);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('ignores an answer that started before the connection dropped', async () => {
        let answer: (value: boolean) => void = () => undefined;
        heartbeat.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
        start();
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        expect(getNetworkState()).toBe('checking');
        net.up = false;
        fireBrowserEvent(false);
        answer(true);
        await jest.advanceTimersByTimeAsync(0);
        expect(getNetworkState()).toBe('offline');
        expect(reload).not.toHaveBeenCalled();
    });

    it('reports state changes and stops cleanly', async () => {
        const states: string[] = [];
        const off = onNetworkStateChange(state => states.push(state));
        start();
        net.up = false;
        socket.next('closed');
        await jest.advanceTimersByTimeAsync(CLOSED_GRACE_MS);
        expect(states).toEqual(['checking', 'offline']);
        stop();
        stop = () => undefined;
        expect(getNetworkState()).toBe('online');
        expect(reportConnectionProblem()).toBe(false);
        off();
    });
});

describe('checkConnection', () => {
    const original_fetch = global.fetch;
    afterEach(() => {
        global.fetch = original_fetch;
        jest.useRealTimers();
    });

    it('asks the server past every cache', async () => {
        const fetch = jest.fn(() => Promise.resolve({ ok: true } as Response));
        global.fetch = fetch as unknown as typeof global.fetch;
        await expect(checkConnection()).resolves.toBe(true);
        const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
        expect(url.startsWith(`${HEARTBEAT_URL}?t=`)).toBe(true);
        expect(init.cache).toBe('no-store');
        expect(init.headers).toEqual({ 'Cache-Control': 'no-cache' });
    });

    it('counts errors, bad answers and silence as no connection', async () => {
        global.fetch = jest.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
        await expect(checkConnection()).resolves.toBe(false);
        global.fetch = jest.fn(() => Promise.resolve({ ok: false } as Response)) as unknown as typeof fetch;
        await expect(checkConnection()).resolves.toBe(false);

        jest.useFakeTimers();
        global.fetch = jest.fn(() => new Promise(() => undefined)) as unknown as typeof fetch;
        const result = checkConnection(1000);
        jest.advanceTimersByTime(1000);
        await expect(result).resolves.toBe(false);
    });
});
