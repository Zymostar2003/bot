import {
    isSocketDown,
    LivenessMonitor,
    RECONNECT_DELAYS_MS,
    ReconnectScheduler,
    STALE_CONNECTING_MS,
} from '../connection-recovery';

class FakeSocket extends EventTarget {
    readyState = 1; // OPEN
    sent: string[] = [];
    send(data: string) {
        this.sent.push(data);
    }
    receive() {
        this.dispatchEvent(new Event('message'));
    }
}

const setOnline = (value: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, value });

describe('ReconnectScheduler', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        setOnline(true);
    });
    afterEach(() => jest.useRealTimers());

    it('retries with growing gaps instead of a tight loop, and starts over after a success', () => {
        const reconnect = jest.fn();
        const scheduler = new ReconnectScheduler(reconnect);

        let elapsed = 0;
        RECONNECT_DELAYS_MS.forEach((delay, i) => {
            scheduler.schedule();
            scheduler.schedule(); // a second close/error for the same failure doesn't add a retry
            jest.advanceTimersByTime(delay - 1);
            expect(reconnect).toHaveBeenCalledTimes(i);
            jest.advanceTimersByTime(1);
            expect(reconnect).toHaveBeenCalledTimes(i + 1);
            elapsed += delay;
        });
        // Capped at the longest gap.
        scheduler.schedule();
        jest.advanceTimersByTime(RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1]);
        expect(reconnect).toHaveBeenCalledTimes(RECONNECT_DELAYS_MS.length + 1);
        expect(elapsed).toBeGreaterThan(0);

        scheduler.reset();
        scheduler.schedule();
        jest.advanceTimersByTime(RECONNECT_DELAYS_MS[0]);
        expect(reconnect).toHaveBeenCalledTimes(RECONNECT_DELAYS_MS.length + 2);
    });

    it('waits for the device to come back online', () => {
        const reconnect = jest.fn();
        const scheduler = new ReconnectScheduler(reconnect);
        setOnline(false);
        scheduler.schedule();
        jest.advanceTimersByTime(60000);
        expect(reconnect).not.toHaveBeenCalled();

        setOnline(true);
        scheduler.now();
        expect(reconnect).toHaveBeenCalledTimes(1);
    });
});

describe('LivenessMonitor', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const setup = () => {
        const socket = new FakeSocket();
        const onDead = jest.fn();
        const monitor = new LivenessMonitor({
            ping: s => s.send('{"ping":1}'),
            onDead,
            idle_ms: 10000,
            pong_timeout_ms: 5000,
            check_every_ms: 1000,
        });
        monitor.watch(socket as unknown as WebSocket);
        return { socket, onDead, monitor };
    };

    it('gives a socket that must prove itself after the page woke only the short deadline', () => {
        const { socket, onDead, monitor } = setup();
        monitor.probe(2000);
        expect(socket.sent).toEqual(['{"ping":1}']);
        jest.advanceTimersByTime(1900);
        expect(onDead).not.toHaveBeenCalled();
        jest.advanceTimersByTime(200);
        expect(onDead).toHaveBeenCalledWith(socket, 'no answer to ping');
    });

    it('keeps a socket that answers the wake-up ping in time', () => {
        const { socket, onDead, monitor } = setup();
        monitor.probe(2000);
        jest.advanceTimersByTime(1000);
        socket.receive();
        jest.advanceTimersByTime(4000);
        expect(onDead).not.toHaveBeenCalled();
    });

    it('shortens the deadline of a ping already in flight without sending another', () => {
        const { socket, onDead, monitor } = setup();
        jest.advanceTimersByTime(10000); // idle: the regular ping goes out
        expect(socket.sent).toHaveLength(1);
        monitor.probe(2000);
        expect(socket.sent).toHaveLength(1);
        jest.advanceTimersByTime(2000);
        expect(onDead).toHaveBeenCalledWith(socket, 'no answer to ping');
    });

    it('leaves a busy socket alone', () => {
        const { socket, onDead } = setup();
        for (let i = 0; i < 30; i++) {
            jest.advanceTimersByTime(1000);
            socket.receive();
        }
        expect(socket.sent).toEqual([]);
        expect(onDead).not.toHaveBeenCalled();
    });

    it('pings an idle socket and keeps it when the server answers', () => {
        const { socket, onDead } = setup();
        jest.advanceTimersByTime(10000);
        expect(socket.sent).toEqual(['{"ping":1}']);
        socket.receive();
        jest.advanceTimersByTime(6000);
        expect(onDead).not.toHaveBeenCalled();
    });

    it('reports a socket that stopped answering, once', () => {
        const { socket, onDead } = setup();
        jest.advanceTimersByTime(10000 + 5000);
        expect(onDead).toHaveBeenCalledTimes(1);
        expect(onDead).toHaveBeenCalledWith(socket, 'no answer to ping');
        jest.advanceTimersByTime(60000);
        expect(onDead).toHaveBeenCalledTimes(1);
    });

    it('probes at once when asked (back online, page shown)', () => {
        const { socket, onDead, monitor } = setup();
        monitor.probe();
        expect(socket.sent).toHaveLength(1);
        jest.advanceTimersByTime(5000);
        expect(onDead).toHaveBeenCalledTimes(1);
    });
});

describe('LivenessMonitor with a socket that is still connecting', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const setup = () => {
        const socket = new FakeSocket();
        socket.readyState = 0; // CONNECTING
        const onDead = jest.fn();
        const monitor = new LivenessMonitor({
            ping: s => s.send('{"ping":1}'),
            onDead,
            idle_ms: 10000,
            pong_timeout_ms: 5000,
            check_every_ms: 1000,
            connect_timeout_ms: 8000,
        });
        monitor.watch(socket as unknown as WebSocket);
        return { socket, onDead, monitor };
    };

    it('gives up on a socket that never finishes connecting (opened while the Wi-Fi was down)', () => {
        const { socket, onDead } = setup();
        jest.advanceTimersByTime(7000);
        expect(onDead).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1000);
        expect(onDead).toHaveBeenCalledTimes(1);
        expect(onDead).toHaveBeenCalledWith(socket, 'connect timeout');
        expect(socket.sent).toEqual([]);
    });

    it('drops a socket at once when the network returns while it has been connecting for a while', () => {
        const { socket, onDead, monitor } = setup();
        monitor.probe(); // just created: left alone
        expect(onDead).not.toHaveBeenCalled();
        jest.advanceTimersByTime(STALE_CONNECTING_MS);
        monitor.probe();
        expect(onDead).toHaveBeenCalledWith(socket, 'still connecting');
    });

    it('starts the idle clock when the socket opens, not when it was created', () => {
        const { socket, onDead } = setup();
        jest.advanceTimersByTime(6000);
        socket.readyState = 1;
        socket.dispatchEvent(new Event('open'));
        jest.advanceTimersByTime(9000);
        expect(socket.sent).toEqual([]);
        jest.advanceTimersByTime(1000);
        expect(socket.sent).toEqual(['{"ping":1}']);
        expect(onDead).not.toHaveBeenCalled();
    });
});

describe('isSocketDown', () => {
    it('counts closing, closed and missing sockets as down, connecting and open ones as up', () => {
        expect(isSocketDown(undefined)).toBe(true);
        expect(isSocketDown({ readyState: 0 })).toBe(false);
        expect(isSocketDown({ readyState: 1 })).toBe(false);
        expect(isSocketDown({ readyState: 2 })).toBe(true);
        expect(isSocketDown({ readyState: 3 })).toBe(true);
    });
});
