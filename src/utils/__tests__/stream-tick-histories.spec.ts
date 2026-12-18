import { streamTickHistories } from '../deriv-websocket';

type TFakeSocket = {
    sent: Record<string, unknown>[];
    closed: boolean;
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
            send(data: string) {
                this.sent.push(JSON.parse(data));
            },
            close() {
                this.closed = true;
            },
            onopen: null,
            onmessage: null,
            onerror: null,
            onclose: null,
            deliver(message: Record<string, unknown>) {
                this.onmessage?.({ data: JSON.stringify(message) });
            },
        };
        sockets.push(socket);
        return socket;
    },
}));
jest.mock('../network-recovery', () => ({ requestNetworkRefresh: jest.fn(() => true) }));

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
        socket.onopen?.();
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

    it('reports once when the feed closes on its own', () => {
        const onClose = jest.fn();
        streamTickHistories(['R_10'], 5, { onUpdate: jest.fn(), onClose });
        sockets[0].onclose?.();
        sockets[0].onerror?.();
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
