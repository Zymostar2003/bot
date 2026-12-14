// Helpers that let the app's WebSockets recover by themselves after Wi-Fi or mobile data drops.
//
// Three problems they fix:
// 1. Retry storms. A socket that failed to open was replaced at once, failed again, and so on, many times a
//    second while offline. Chrome then throttles new connections for that tab, so even a refresh stayed stuck
//    until the tab was closed. ReconnectScheduler retries with growing gaps and waits for `online` when the
//    device is offline.
// 2. Silent dead sockets. When the network switches (Wi-Fi <-> data), a socket can stay "open" with nothing
//    arriving, and the browser may take minutes to notice. LivenessMonitor pings an idle socket and reports it
//    dead if no answer comes back, and probes at once when the device comes back online or the page is shown.
// 3. Sockets stuck while connecting. A socket opened while the Wi-Fi was down (or half up: joined but no route
//    yet) can sit in CONNECTING for minutes, and nothing else treated that as a failure: "connecting" looked
//    healthy, so no reconnect was ever tried. Worse, browsers open only one WebSocket at a time to the same host
//    (RFC 6455 4.1), so every other socket of the page (ticks, chart, account) queued behind the stuck one and
//    the whole page froze until the tab was closed. LivenessMonitor now gives a connecting socket
//    CONNECT_TIMEOUT_MS, and drops one at once when the network comes back while it is still connecting (it was
//    started over the dead network).

/** WebSocket ready states, as numbers: a mocked or patched WebSocket class may not carry the constants. */
export const WS_CONNECTING = 0;
export const WS_OPEN = 1;

/** A socket still connecting after this long is given up on. */
export const CONNECT_TIMEOUT_MS = 10000;
/** Back online or page shown while a socket has been connecting at least this long: it was started over the dead
 * network, so it is replaced at once rather than waited on. */
export const STALE_CONNECTING_MS = 2500;

export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 15000];

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export class ReconnectScheduler {
    private attempt = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly reconnect: () => void,
        private readonly delays: number[] = RECONNECT_DELAYS_MS
    ) {}

    get is_pending() {
        return this.timer !== null;
    }

    // Plans one retry after the next delay. While the device is offline nothing is planned: call now() on `online`.
    schedule() {
        if (this.timer || isOffline()) return;
        const delay = this.delays[Math.min(this.attempt, this.delays.length - 1)];
        this.attempt += 1;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.reconnect();
        }, delay);
    }

    // Retries immediately (e.g. the device just came back online); the backoff keeps counting.
    now() {
        this.cancel();
        this.reconnect();
    }

    // The connection opened: the next failure starts again from the shortest delay.
    reset() {
        this.attempt = 0;
        this.cancel();
    }

    cancel() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }
}

type TLivenessOptions = {
    // Sends a lightweight request the server always answers (e.g. {"ping": 1}).
    ping: (socket: WebSocket) => void;
    // Called once when the socket stopped answering (or never opened); the owner should replace it.
    onDead: (socket: WebSocket, reason: string) => void;
    idle_ms?: number;
    pong_timeout_ms?: number;
    check_every_ms?: number;
    connect_timeout_ms?: number;
};

export class LivenessMonitor {
    private socket: WebSocket | null = null;
    private watched_at = 0;
    private last_message_at = 0;
    private ping_sent_at = 0;
    /** The answer time allowed to the ping in flight (shorter for a ping sent when the page wakes). */
    private ping_deadline_ms = 0;
    private interval: ReturnType<typeof setInterval> | null = null;
    private readonly idle_ms: number;
    private readonly pong_timeout_ms: number;
    private readonly check_every_ms: number;
    private readonly connect_timeout_ms: number;

    constructor(private readonly options: TLivenessOptions) {
        this.idle_ms = options.idle_ms ?? 15000;
        this.pong_timeout_ms = options.pong_timeout_ms ?? 8000;
        this.check_every_ms = options.check_every_ms ?? 4000;
        this.connect_timeout_ms = options.connect_timeout_ms ?? CONNECT_TIMEOUT_MS;
    }

    private onMessage = () => {
        this.last_message_at = Date.now();
        this.ping_sent_at = 0;
    };

    private onOpen = () => {
        this.last_message_at = Date.now();
        this.ping_sent_at = 0;
    };

    /** Watches a socket from the moment it is created (connecting) or opened. */
    watch(socket: WebSocket) {
        if (this.socket === socket && this.interval) return;
        this.stop();
        this.socket = socket;
        this.watched_at = Date.now();
        this.last_message_at = Date.now();
        this.ping_sent_at = 0;
        socket.addEventListener('message', this.onMessage);
        socket.addEventListener('open', this.onOpen);
        this.interval = setInterval(this.check, this.check_every_ms);
    }

    stop() {
        if (this.interval) clearInterval(this.interval);
        this.interval = null;
        this.socket?.removeEventListener('message', this.onMessage);
        this.socket?.removeEventListener('open', this.onOpen);
        this.socket = null;
        this.ping_sent_at = 0;
    }

    private dead(socket: WebSocket, reason: string) {
        this.stop();
        this.options.onDead(socket, reason);
    }

    // Asks the socket to prove it is alive now (after `online`, or when the page becomes visible or wakes). A
    // socket still connecting since before the network came back is dropped at once. `timeout_ms` shortens the
    // time it gets to answer (a ping already in flight keeps its send time, so it gets no extra time).
    probe(timeout_ms?: number) {
        const { socket } = this;
        if (!socket) return;
        if (socket.readyState === WS_CONNECTING) {
            if (Date.now() - this.watched_at >= STALE_CONNECTING_MS) this.dead(socket, 'still connecting');
            return;
        }
        if (socket.readyState !== WS_OPEN) return;
        if (this.ping_sent_at) {
            if (timeout_ms) this.ping_deadline_ms = Math.min(this.ping_deadline_ms, timeout_ms);
            return;
        }
        this.sendPing(socket, timeout_ms);
    }

    private sendPing(socket: WebSocket, timeout_ms = this.pong_timeout_ms) {
        this.ping_sent_at = Date.now();
        this.ping_deadline_ms = timeout_ms;
        // A short deadline needs checking before the next regular round.
        if (timeout_ms < this.pong_timeout_ms) setTimeout(this.check, timeout_ms + 50);
        try {
            this.options.ping(socket);
        } catch {
            // A send on a broken socket throws in some browsers: the pong timeout handles it.
        }
    }

    check = () => {
        const { socket } = this;
        if (!socket) return;
        const now = Date.now();
        if (socket.readyState === WS_CONNECTING) {
            if (now - this.watched_at >= this.connect_timeout_ms) this.dead(socket, 'connect timeout');
            return;
        }
        if (socket.readyState !== WS_OPEN) return;
        if (this.ping_sent_at) {
            if (now - this.ping_sent_at >= this.ping_deadline_ms) this.dead(socket, 'no answer to ping');
            return;
        }
        if (now - this.last_message_at >= this.idle_ms) this.sendPing(socket);
    };
}

/** A socket is down (or about to be): closing or closed, or there is none. CONNECTING counts as up; the
 * LivenessMonitor watching it gives it CONNECT_TIMEOUT_MS. */
export const isSocketDown = (socket?: { readyState?: number } | null) => {
    const ready_state = socket?.readyState;
    return ready_state === undefined || ready_state > WS_OPEN;
};

export const sendPing = (socket: WebSocket) => socket.send(JSON.stringify({ ping: 1 }));
