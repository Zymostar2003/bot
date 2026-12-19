import { FRESHNESS_CHECK_MS, STALE_TICKS_MS, streamTickHistories } from '../deriv-websocket';

type TFakeSocket = {
    sent: Record<string, unknown>[];
    closed: boolean;
    readyState: number;
    listeners: Record<string, (() => void)[]>;
    addEventListener: (type: string, listener: () => void) => void;
    removeEventListener: (type: string, listener: () => void) => void;
    open: () => void;
    send: (data: string) => void;
    close: () => void;
    onopen: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
    onerror: (() => void) | null;
    onclose: (() => void) | null;
    deliver: (message: Record<string, unknown>) => void;
};

const sockets: TFakeSocket[] = [];

jest.mock('@/external/bot-skeleton/services/api/public-socket', () => ({
    PUBLIC_WS_URL: 'wss://example.test/ws',
    createPublicSocket: () => {
        const socket: TFakeSocket = {
            sent: [],
            closed: false,
            readyState: 0,
            listeners: {},
            addEventListener(type: string, listener: () => void) {
                (this.listeners[type] ??= []).push(listener);
            },
            removeEventListener(type: string, listener: () => void) {
                this.listeners[type] = (this.listeners[type] ?? []).filter(item => item !== listener);
            },
            open() {
                this.readyState = 1;
                this.listeners.open?.forEach(listener => listener());
                this.onopen?.();
            },
            send(data: string) {
                this.sent.push(JSON.parse(data));
            },
            close() {
                this.closed = true;
                this.readyState = 3;
            },
            onopen: null,
            onmessage: null,
            onerror: null,
            onclose: null,
            deliver(message: Record<string, unknown>) {
                this.listeners.message?.forEach(listener => listener());
                this.onmessage?.({ data: JSON.stringify(message) });
            },
        };
        sockets.push(socket);
        return socket;
    },
}));
jest.mock('../network-recovery', () => ({
    NETWORK_RESTORED_EVENT: 'app:network-restored',
    requestNetworkRefresh: jest.fn(() => true),
}));

const history = (symbol: string, from: number, n: number) => ({
    msg_type: 'history',
    echo_req: { ticks_history: symbol },
    pip_size: 2,
    history: {
        times: Array.from({ length: n }, (_, i) => from + i),
        prices: Array.from({ length: n }, (_, i) => String(100 + i / 100)),
    },
});
const tick = (symbol: string, epoch: number, quote: number) => ({
    msg_type: 'tick',
    tick: { symbol, epoch, quote },
});

describe('streamTickHistories', () => {
    beforeEach(() => sockets.splice(0));

    it('subscribes every market, keeps the last ticks and appends new ones', () => {
        const updates: { symbol: string; length: number; last: number; pip?: number }[] = [];
        const stop = streamTickHistories(['R_10', 'R_50'], 5, {
            onUpdate: (symbol, ticks, pip) =>
                updates.push({ symbol, length: ticks.length, last: ticks[ticks.length - 1].epoch, pip }),
        });
        const socket = sockets[0];
        socket.open();
        expect(socket.sent).toEqual([
            { ticks_history: 'R_10', count: 5, end: 'latest', style: 'ticks', subscribe: 1 },
            { ticks_history: 'R_50', count: 5, end: 'latest', style: 'ticks', subscribe: 1 },
        ]);

        socket.deliver(history('R_10', 1000, 7));
        expect(updates[0]).toEqual({ symbol: 'R_10', length: 5, last: 1006, pip: 2 });

        socket.deliver(tick('R_10', 1007, 100.5));
        expect(updates[1]).toEqual({ symbol: 'R_10', length: 5, last: 1007, pip: 2 });

        // A repeated or older tick is ignored, as is a tick before the market's history came in.
        socket.deliver(tick('R_10', 1007, 100.5));
        socket.deliver(tick('R_50', 2000, 50));
        expect(updates).toHaveLength(2);

        stop();
        expect(socket.closed).toBe(true);
        socket.deliver(tick('R_10', 1008, 100.6));
        expect(updates).toHaveLength(2);
    });

    describe('recovering by itself', () => {
        const subscribes = (socket: TFakeSocket) => socket.sent.filter(request => 'ticks_history' in request);

        beforeEach(() => jest.useFakeTimers());
        afterEach(() => {
            jest.useRealTimers();
            jest.restoreAllMocks();
        });

        it('opens a new socket after a close and asks for every history again', () => {
            const onStatus = jest.fn();
            const updates: number[] = [];
            const stop = streamTickHistories(['R_10', 'R_50'], 5, {
                onUpdate: (_symbol, ticks) => updates.push(ticks[ticks.length - 1].epoch),
                onStatus,
            });
            sockets[0].open();
            sockets[0].deliver(history('R_10', 1000, 5));

            sockets[0].close();
            sockets[0].onclose?.();
            expect(onStatus).toHaveBeenLastCalledWith('reconnecting');
            expect(sockets).toHaveLength(1);

            jest.advanceTimersByTime(500);
            expect(sockets).toHaveLength(2);
            sockets[1].open();
            expect(subscribes(sockets[1])).toHaveLength(2);

            // The new history fills in what was missed while the feed was down.
            sockets[1].deliver(history('R_10', 1030, 5));
            expect(onStatus).toHaveBeenLastCalledWith('live');
            expect(updates[updates.length - 1]).toBe(1034);
            stop();
        });

        it('replaces a socket that looks open but stopped sending ticks', () => {
            const onStatus = jest.fn();
            const stop = streamTickHistories(['R_10'], 5, { onUpdate: jest.fn(), onStatus });
            sockets[0].open();
            sockets[0].deliver(history('R_10', 1000, 5));

            jest.advanceTimersByTime(STALE_TICKS_MS + FRESHNESS_CHECK_MS);
            expect(sockets[0].closed).toBe(true);
            expect(onStatus).toHaveBeenLastCalledWith('reconnecting');

            jest.advanceTimersByTime(1000);
            expect(sockets).toHaveLength(2);
            stop();
        });

        it('waits for the connection while offline, then reconnects at once', () => {
            const on_line = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
            const stop = streamTickHistories(['R_10'], 5, { onUpdate: jest.fn() });
            sockets[0].open();
            sockets[0].close();
            sockets[0].onclose?.();

            jest.advanceTimersByTime(60000);
            expect(sockets).toHaveLength(1);

            on_line.mockReturnValue(true);
            window.dispatchEvent(new Event('online'));
            expect(sockets).toHaveLength(2);
            stop();
        });

        it('reconnects when the page wakes and its ticks are old', () => {
            const stop = streamTickHistories(['R_10'], 5, { onUpdate: jest.fn() });
            sockets[0].open();
            sockets[0].deliver(history('R_10', 1000, 5));

            jest.setSystemTime(Date.now() + 10000);
            window.dispatchEvent(new Event('app:page-wake'));
            expect(sockets[0].closed).toBe(true);
            expect(sockets).toHaveLength(2);
            stop();
        });

        it('stops for good: no reconnect after stop()', () => {
            const onStatus = jest.fn();
            const stop = streamTickHistories(['R_10'], 5, { onUpdate: jest.fn(), onStatus });
            sockets[0].open();
            sockets[0].close();
            sockets[0].onclose?.();
            stop();

            jest.advanceTimersByTime(60000);
            window.dispatchEvent(new Event('online'));
            expect(sockets).toHaveLength(1);
        });
    });
});
