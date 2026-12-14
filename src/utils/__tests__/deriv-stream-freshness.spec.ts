import { DerivStream, FRESHNESS_CHECK_MS, STALE_TICKS_MS } from '../deriv-websocket';
import { requestNetworkRefresh } from '../network-recovery';

type TFakeSocket = {
    readyState: number;
    sent: Record<string, unknown>[];
    send: (data: string) => void;
    close: () => void;
    onopen: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
    onerror: (() => void) | null;
    onclose: (() => void) | null;
    listeners: ((event: { data: string }) => void)[];
    addEventListener: (type: string, listener: (event: { data: string }) => void) => void;
    removeEventListener: () => void;
    deliver: (message: Record<string, unknown>) => void;
};

const sockets: TFakeSocket[] = [];

jest.mock('@/external/bot-skeleton/services/api/public-socket', () => ({
    PUBLIC_WS_URL: 'wss://example.test/ws',
    createPublicSocket: () => {
        const socket: TFakeSocket = {
            readyState: 0,
            sent: [],
            send(data: string) {
                const request = JSON.parse(data);
                this.sent.push(request);
                // The server answers pings even when the tick subscription is gone.
                if (request.ping) this.deliver({ msg_type: 'ping', ping: 'pong' });
            },
            close() {
                this.readyState = 3;
            },
            onopen: null,
            onmessage: null,
            onerror: null,
            onclose: null,
            listeners: [],
            addEventListener(type: string, listener: (event: { data: string }) => void) {
                if (type === 'message') this.listeners.push(listener);
            },
            removeEventListener: () => undefined,
            deliver(message: Record<string, unknown>) {
                const event = { data: JSON.stringify(message) };
                this.listeners.forEach(listener => listener(event));
                this.onmessage?.(event);
            },
        };
        sockets.push(socket);
        return socket;
    },
}));
jest.mock('../network-recovery', () => ({ requestNetworkRefresh: jest.fn(() => true) }));

const open = (socket: TFakeSocket) => {
    socket.readyState = 1;
    socket.onopen?.();
};
const tick = (socket: TFakeSocket, symbol = 'R_10') =>
    socket.deliver({ msg_type: 'tick', tick: { symbol, epoch: Math.floor(Date.now() / 1000), quote: 1.23 } });
const subscribed = (socket: TFakeSocket) => socket.sent.some(request => request.ticks === 'R_10' && request.subscribe);

describe('DerivStream when live ticks stop', () => {
    let stream: DerivStream;

    beforeEach(() => {
        jest.useFakeTimers();
        sockets.length = 0;
        (requestNetworkRefresh as jest.Mock).mockClear();
        stream = new DerivStream({ tag: 'test' });
        stream.subscribeTicks('R_10');
        open(sockets[0]);
        jest.advanceTimersByTime(200);
    });

    afterEach(() => {
        stream.destroy();
        jest.useRealTimers();
    });

    it('reconnects and subscribes again, then refreshes the page if ticks still do not come', () => {
        expect(subscribed(sockets[0])).toBe(true);
        tick(sockets[0]);

        // The socket stays "open" and answers nothing: the subscription is gone.
        jest.advanceTimersByTime(STALE_TICKS_MS + FRESHNESS_CHECK_MS);
        expect(sockets).toHaveLength(2);
        open(sockets[1]);
        jest.advanceTimersByTime(200);
        expect(subscribed(sockets[1])).toBe(true);
        expect(requestNetworkRefresh).not.toHaveBeenCalled();

        jest.advanceTimersByTime(STALE_TICKS_MS + FRESHNESS_CHECK_MS);
        expect(requestNetworkRefresh).toHaveBeenCalledTimes(1);
    });

    it('leaves a stream alone while ticks keep coming', () => {
        for (let t = 0; t < 4 * STALE_TICKS_MS; t += 1000) {
            tick(sockets[0]);
            jest.advanceTimersByTime(1000);
        }
        expect(sockets).toHaveLength(1);
        expect(requestNetworkRefresh).not.toHaveBeenCalled();
    });

    it('leaves a symbol that never ticked alone (a closed market)', () => {
        jest.advanceTimersByTime(4 * STALE_TICKS_MS);
        expect(sockets).toHaveLength(1);
        expect(requestNetworkRefresh).not.toHaveBeenCalled();
    });

    it('stops checking once destroyed', () => {
        tick(sockets[0]);
        stream.destroy();
        jest.advanceTimersByTime(4 * STALE_TICKS_MS);
        expect(sockets).toHaveLength(1);
    });
});
