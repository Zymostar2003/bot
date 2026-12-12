// Helpers that let the app's WebSockets recover by themselves after Wi-Fi or mobile data drops.
//
// Two problems they fix:
// 1. Retry storms. A socket that failed to open was replaced at once, failed again, and so on, many times a
//    second while offline. Chrome then throttles new connections for that tab, so even a refresh stayed stuck
//    until the tab was closed. ReconnectScheduler retries with growing gaps and waits for `online` when the
//    device is offline.
// 2. Silent dead sockets. When the network switches (Wi-Fi <-> data), a socket can stay "open" with nothing
//    arriving, and the browser may take minutes to notice. LivenessMonitor pings an idle socket and reports it
//    dead if no answer comes back, and probes at once when the device comes back online or the page is shown.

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
    // Called once when the socket stopped answering; the owner should replace it.
    onDead: (socket: WebSocket) => void;
    idle_ms?: number;
    pong_timeout_ms?: number;
    check_every_ms?: number;
};

export class LivenessMonitor {
    private socket: WebSocket | null = null;
    private last_message_at = 0;
    private ping_sent_at = 0;
    private interval: ReturnType<typeof setInterval> | null = null;
    private readonly idle_ms: number;
    private readonly pong_timeout_ms: number;
    private readonly check_every_ms: number;

    constructor(private readonly options: TLivenessOptions) {
        this.idle_ms = options.idle_ms ?? 15000;
        this.pong_timeout_ms = options.pong_timeout_ms ?? 8000;
        this.check_every_ms = options.check_every_ms ?? 4000;
    }

    private onMessage = () => {
        this.last_message_at = Date.now();
        this.ping_sent_at = 0;
    };

    watch(socket: WebSocket) {
        this.stop();
        this.socket = socket;
        this.last_message_at = Date.now();
        this.ping_sent_at = 0;
        socket.addEventListener('message', this.onMessage);
        this.interval = setInterval(this.check, this.check_every_ms);
    }

    stop() {
        if (this.interval) clearInterval(this.interval);
        this.interval = null;
        this.socket?.removeEventListener('message', this.onMessage);
        this.socket = null;
        this.ping_sent_at = 0;
    }

    // Asks the socket to prove it is alive now (after `online`, or when the page becomes visible).
    probe() {
        const { socket } = this;
        if (!socket || socket.readyState !== WebSocket.OPEN || this.ping_sent_at) return;
        this.sendPing(socket);
    }

    private sendPing(socket: WebSocket) {
        this.ping_sent_at = Date.now();
        try {
            this.options.ping(socket);
        } catch {
            // A send on a broken socket throws in some browsers: the pong timeout handles it.
        }
    }

    check = () => {
        const { socket } = this;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        const now = Date.now();
        if (this.ping_sent_at) {
            if (now - this.ping_sent_at >= this.pong_timeout_ms) {
                this.stop();
                this.options.onDead(socket);
            }
            return;
        }
        if (now - this.last_message_at >= this.idle_ms) this.sendPing(socket);
    };
}

export const sendPing = (socket: WebSocket) => socket.send(JSON.stringify({ ping: 1 }));
