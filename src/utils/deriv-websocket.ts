import { createPublicSocket, PUBLIC_WS_URL } from '@/external/bot-skeleton/services/api/public-socket';
import { TCandle, TTick } from './signal-engine/types';
import { connectionLog } from './connection-log';
import { LivenessMonitor, RECONNECT_DELAYS_MS, ReconnectScheduler, sendPing, WS_OPEN } from './connection-recovery';
import { NETWORK_RESTORED_EVENT, requestNetworkRefresh } from './network-recovery';
import { PAGE_WAKE_EVENT, WAKE_PONG_TIMEOUT_MS } from './page-lifecycle';

// Live ticks must keep coming, not just pings: a socket can reconnect and answer pings while its tick subscription
// never came back, which leaves the page showing frozen digits. A stream whose symbol was live and then sends no
// tick for this long (while the page is shown) reconnects and subscribes again; if ticks still don't come, the
// page refreshes, as after an outage (never while a bot runs). Symbols that never ticked (a closed market) are
// left alone.
export const STALE_TICKS_MS = 15000;
export const FRESHNESS_CHECK_MS = 5000;
// Back online or shown again with ticks older than this: reconnect at once instead of waiting.
export const RESUME_STALE_MS = 8000;

// ═══════════════════════════════════════════════════════════════════════════
// DERIV WEBSOCKET CLIENT — High-Reliability Data Stream Engine
// Matches the proven reference terminal architecture:
// 1. Direct WebSocket connection to Deriv's public endpoint (no app_id or auth; works from any origin).
//    The legacy v3 endpoint now refuses connections, so it is only used when a server is set on /endpoint.
// 2. Parallel batch-fetching with req_id tracking and NO subscribe:1 for scans
//    (completes in < 2s with zero subscription leaks).
// 3. Isolated, auto-reconnecting stream client for continuous live ticks and
//    candles, with 25s keepalive ping and latency / network strength tracking.
// 4. Automatic recovery on page visibility change (handles mobile sleep/wake).
// ═══════════════════════════════════════════════════════════════════════════

export const PUBLIC_APP_ID = 1089;

const getConfiguredServer = () =>
    typeof window !== 'undefined' ? window.localStorage.getItem('config.server_url') : null;

export function getDerivWSUrl(app_id?: number): string {
    const configured_server = getConfiguredServer();
    if (!configured_server) return PUBLIC_WS_URL;

    const configured_app_id = typeof window !== 'undefined' ? window.localStorage.getItem('config.app_id') : null;
    const final_app_id = configured_app_id ? parseInt(configured_app_id, 10) : app_id || PUBLIC_APP_ID;

    return `wss://${configured_server}/websockets/v3?app_id=${final_app_id}&l=en&brand=deriv`;
}

// The public endpoint renames fields (e.g. underlying_symbol); createPublicSocket translates them back to the
// legacy names this client and the stores expect.
const openDerivSocket = (): WebSocket =>
    getConfiguredServer() ? new WebSocket(getDerivWSUrl()) : createPublicSocket(PUBLIC_WS_URL);

// ── Batch History Fetcher (used by Scanner & Agent) ──────────────────────
// Sends one-shot ticks_history requests in parallel over a single dedicated
// WebSocket, without subscribing, matching responses by req_id.
export async function fetchHistoryBatch(
    symbols: string[],
    count = 1000,
    options?: {
        timeoutMs?: number;
        onProgress?: (received: number, total: number) => void;
    }
): Promise<Map<string, TTick[]>> {
    if (!symbols.length) return new Map();

    const timeoutMs = options?.timeoutMs || 15000;
    const reqMap: Record<number, string> = {};
    const results = new Map<string, TTick[]>();

    symbols.forEach((sym, idx) => {
        reqMap[9100 + idx] = sym;
    });

    return new Promise(resolve => {
        let ws: WebSocket | null = null;
        let isDone = false;
        let timer: any = null;

        const cleanup = () => {
            if (isDone) return;
            isDone = true;
            if (timer) clearTimeout(timer);
            if (ws) {
                ws.onopen = null;
                ws.onmessage = null;
                ws.onerror = null;
                ws.onclose = null;
                try {
                    ws.close();
                } catch {
                    /* ignore */
                }
                ws = null;
            }
        };

        const finish = () => {
            cleanup();
            resolve(results);
        };

        timer = setTimeout(finish, timeoutMs);

        try {
            ws = openDerivSocket();
        } catch {
            finish();
            return;
        }

        ws.onopen = () => {
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            symbols.forEach((sym, idx) => {
                const req_id = 9100 + idx;
                try {
                    ws?.send(
                        JSON.stringify({
                            ticks_history: sym,
                            count,
                            end: 'latest',
                            style: 'ticks',
                            req_id,
                        })
                    );
                } catch {
                    /* ignore */
                }
            });
        };

        ws.onmessage = (event: MessageEvent) => {
            let data: any;
            try {
                data = JSON.parse(event.data);
            } catch {
                return;
            }

            if (!data || data.msg_type !== 'history' || !data.history) return;

            const req_id = data.req_id || data.echo_req?.req_id;
            const sym = reqMap[req_id];
            if (!sym) return;

            const prices: number[] = data.history.prices || [];
            const times: number[] = data.history.times || [];
            const ticks: TTick[] = [];

            for (let i = 0; i < prices.length; i++) {
                ticks.push({
                    epoch: times[i] ?? Math.floor(Date.now() / 1000),
                    quote: typeof prices[i] === 'number' ? prices[i] : parseFloat(prices[i]),
                });
            }

            results.set(sym, ticks);
            options?.onProgress?.(results.size, symbols.length);

            if (results.size >= symbols.length) {
                finish();
            }
        };

        ws.onerror = finish;
        ws.onclose = finish;
    });
}

// ── Live histories of several markets (used by the Smart Analysis atomic scan) ──────
// One dedicated socket: the last `count` ticks of each market, then every new tick, keeping `count` per market.
// `onUpdate` gets the market, its ticks (oldest first) and its decimal places after every change.
//
// The feed recovers by itself, like DerivStream. It used to stop for good when its socket closed (the scan then said
// "The live feed stopped" until tapped again), and a socket that died silently (Wi-Fi <-> data on a phone) left the
// scan showing frozen markets as live. Now:
// - a socket that closes is replaced after growing gaps, at once when the connection comes back or the page wakes;
// - a quiet socket is pinged and replaced if it does not answer (LivenessMonitor), as is one stuck connecting;
// - ticks that stop for STALE_TICKS_MS while the page is shown replace the socket too;
// - each new socket asks for every market's last `count` ticks again, which fills in what was missed meanwhile.
// `onStatus` says when the feed is down ('reconnecting') and live again ('live'). Returns a function that stops it.
export type TFeedStatus = 'live' | 'reconnecting';

export function streamTickHistories(
    symbols: string[],
    count: number,
    {
        onUpdate,
        onStatus,
    }: {
        onUpdate: (symbol: string, ticks: TTick[], pip_size?: number) => void;
        onStatus?: (status: TFeedStatus) => void;
    }
): () => void {
    const buffers = new Map<string, TTick[]>();
    const pips = new Map<string, number>();
    let ws: WebSocket | null = null;
    let stopped = false;
    let status: TFeedStatus = 'live';
    // When the current socket last brought a tick (or opened): ticks older than this while shown mean it is dead.
    let last_tick_at = 0;
    // The current socket has brought data: the next failure starts again from the shortest retry gap.
    let has_data = false;

    const setStatus = (next: TFeedStatus) => {
        if (stopped || status === next) return;
        status = next;
        onStatus?.(next);
    };

    const isShown = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
    const isDown = () => !ws || ws.readyState > WS_OPEN;

    const detach = () => {
        liveness.stop();
        if (!ws) return;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
            ws.close();
        } catch {
            /* ignore */
        }
        ws = null;
    };

    // The socket closed or is dead: drop it and plan the next one.
    const lose = (reason: string) => {
        if (stopped) return;
        if (status === 'live') connectionLog('Atoms', `scan feed ${reason}: reconnecting`);
        detach();
        setStatus('reconnecting');
        scheduler.schedule();
    };

    const liveness = new LivenessMonitor({
        ping: sendPing,
        onDead: (socket, reason) => {
            if (socket === ws) lose(`dead (${reason})`);
        },
    });

    const onData = () => {
        last_tick_at = Date.now();
        if (!has_data) {
            has_data = true;
            scheduler.reset();
        }
        if (status === 'reconnecting') connectionLog('Atoms', 'scan feed live again');
        setStatus('live');
    };

    const onMessage = (event: MessageEvent) => {
        let d: any;
        try {
            d = JSON.parse(event.data);
        } catch {
            return;
        }
        if (d?.msg_type === 'history' && d.history) {
            const symbol: string | undefined = d.echo_req?.ticks_history;
            if (!symbol) return;
            if (typeof d.pip_size === 'number') pips.set(symbol, d.pip_size);
            const prices: (number | string)[] = d.history.prices || [];
            const times: number[] = d.history.times || [];
            const ticks = prices.map((price, i) => ({
                epoch: times[i],
                quote: typeof price === 'number' ? price : parseFloat(price),
            }));
            buffers.set(symbol, ticks.slice(-count));
            onData();
            onUpdate(symbol, buffers.get(symbol) as TTick[], pips.get(symbol));
        } else if (d?.msg_type === 'tick' && d.tick) {
            const symbol: string | undefined = d.tick.symbol;
            const buffer = symbol ? buffers.get(symbol) : undefined;
            if (!symbol || !buffer) return;
            const tick = {
                epoch: d.tick.epoch,
                quote: typeof d.tick.quote === 'number' ? d.tick.quote : parseFloat(d.tick.quote),
            };
            onData();
            if (buffer.length && buffer[buffer.length - 1].epoch >= tick.epoch) return;
            const next = [...buffer.slice(-(count - 1)), tick];
            buffers.set(symbol, next);
            onUpdate(symbol, next, pips.get(symbol));
        }
    };

    const open = () => {
        if (stopped || !isDown()) return;
        detach();
        has_data = false;
        let socket: WebSocket;
        try {
            socket = openDerivSocket();
        } catch {
            lose('could not open');
            return;
        }
        ws = socket;
        socket.onopen = () => {
            if (socket !== ws) return;
            last_tick_at = Date.now();
            liveness.watch(socket);
            symbols.forEach(symbol =>
                socket.send(
                    JSON.stringify({ ticks_history: symbol, count, end: 'latest', style: 'ticks', subscribe: 1 })
                )
            );
        };
        socket.onmessage = onMessage;
        socket.onerror = () => {
            if (socket === ws) lose('failed');
        };
        socket.onclose = () => {
            if (socket === ws) lose('closed');
        };
        // Watched while connecting too: a socket opened over a dead network is given up on.
        liveness.watch(socket);
    };

    const scheduler = new ReconnectScheduler(open);

    // Back online, shown again or awake: reconnect now if the feed is down or its ticks are old, else make the
    // socket prove it still answers.
    const checkNow = (pong_timeout_ms?: number) => {
        if (stopped) return;
        if (isDown()) {
            scheduler.now();
            return;
        }
        if (ws?.readyState === WS_OPEN && last_tick_at && Date.now() - last_tick_at > RESUME_STALE_MS) {
            lose('has old ticks');
            scheduler.now();
            return;
        }
        liveness.probe(pong_timeout_ms);
    };
    const onOnline = () => checkNow();
    const onWake = () => checkNow(WAKE_PONG_TIMEOUT_MS);
    const onVisibility = () => {
        if (isShown()) checkNow();
    };

    const freshness = setInterval(() => {
        if (stopped || !isShown() || isOffline()) return;
        // A retry skipped while the phone said it was offline, and no online event came after it.
        if (isDown()) {
            if (!scheduler.is_pending) scheduler.schedule();
            return;
        }
        if (ws?.readyState === WS_OPEN && last_tick_at && Date.now() - last_tick_at > STALE_TICKS_MS)
            lose('sent no ticks');
    }, FRESHNESS_CHECK_MS);

    if (typeof window !== 'undefined') {
        window.addEventListener('online', onOnline);
        window.addEventListener(NETWORK_RESTORED_EVENT, onOnline);
        window.addEventListener(PAGE_WAKE_EVENT, onWake);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

    const stop = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(freshness);
        scheduler.cancel();
        detach();
        if (typeof window !== 'undefined') {
            window.removeEventListener('online', onOnline);
            window.removeEventListener(NETWORK_RESTORED_EVENT, onOnline);
            window.removeEventListener(PAGE_WAKE_EVENT, onWake);
        }
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };

    open();
    return stop;
}

// ── Long history (used by the Smart Analysis pattern tester) ─────────────
// Deriv returns a limited number of ticks per request (HISTORY_PAGE at most), so this pages backwards from the latest tick over one
// dedicated socket until `total` ticks are in, the market has no older ticks, or `timeoutMs` runs out. Resolves
// with whatever arrived (oldest first) and the market's decimal places.
export const HISTORY_PAGE = 5000;

export function fetchLongHistory(
    symbol: string,
    total: number,
    options?: { timeoutMs?: number; onProgress?: (received: number, total: number) => void }
): Promise<{ ticks: TTick[]; pip_size?: number }> {
    const timeoutMs = options?.timeoutMs ?? 60000;
    return new Promise(resolve => {
        let ticks: TTick[] = [];
        let pip_size: number | undefined;
        let ws: WebSocket | null = null;
        let is_done = false;

        const finish = () => {
            if (is_done) return;
            is_done = true;
            clearTimeout(timer);
            if (ws) {
                ws.onopen = null;
                ws.onmessage = null;
                ws.onerror = null;
                ws.onclose = null;
                try {
                    ws.close();
                } catch {
                    /* ignore */
                }
            }
            resolve({ ticks, pip_size });
        };
        const timer = setTimeout(finish, timeoutMs);

        const requestPage = (end: number | 'latest') => {
            const count = Math.min(HISTORY_PAGE, total - ticks.length);
            ws?.send(JSON.stringify({ ticks_history: symbol, count, end, style: 'ticks' }));
        };

        try {
            ws = openDerivSocket();
        } catch {
            finish();
            return;
        }
        ws.onopen = () => requestPage('latest');
        ws.onmessage = (event: MessageEvent) => {
            let data: any;
            try {
                data = JSON.parse(event.data);
            } catch {
                return;
            }
            if (data?.msg_type !== 'history') return;
            if (data.error || !data.history) return finish();
            if (typeof data.pip_size === 'number') pip_size = data.pip_size;
            const prices: (number | string)[] = data.history.prices || [];
            const times: number[] = data.history.times || [];
            const page: TTick[] = prices.map((price, i) => ({
                epoch: times[i],
                quote: typeof price === 'number' ? price : parseFloat(price),
            }));
            const oldest = ticks[0]?.epoch ?? Infinity;
            const older = page.filter(t => t.epoch < oldest);
            ticks = [...older, ...ticks];
            options?.onProgress?.(ticks.length, total);
            // Pages can be shorter than asked (the public server sends up to 2000): stop only when nothing older came.
            if (!older.length || ticks.length >= total) return finish();
            requestPage(ticks[0].epoch - 1);
        };
        ws.onerror = finish;
        ws.onclose = finish;
    });
}

// ── Persistent Stream Client (used by Signal Engine, Smart Analysis, Scanner, Agent) ────
export type TStreamCallbacks = {
    onTick?: (tick: TTick, pip_size: number, allTicks: TTick[]) => void;
    onTickHistory?: (ticks: TTick[], pip_size: number) => void;
    onCandle?: (candle: TCandle) => void;
    onCandleHistory?: (candles: TCandle[]) => void;
    onSymbols?: (symbols: any[]) => void;
    onLatency?: (latencyMs: number, strength: 1 | 2 | 3 | 4) => void;
    onStatusChange?: (isConnected: boolean) => void;
};

export type TDerivStreamOptions = {
    tag?: string;
    symbol?: string;
    count?: number;
    granularity?: number;
    callbacks?: TStreamCallbacks;
    onTick?: (tick: TTick, allTicks: TTick[], pip_size: number) => void;
    onTickHistory?: (ticks: TTick[], pip_size: number) => void;
    onCandle?: (candle: TCandle) => void;
    onCandleHistory?: (candles: TCandle[]) => void;
};

const CANDLES_TIMEOUT_MS = 8000;
const CANDLES_ERROR_RETRY_MS = 1500;
const CANDLES_MAX_RETRIES = 3;

export class DerivStream {
    private ws: WebSocket | null = null;
    private is_destroyed = false;
    private ping_timer: any = null;
    private reconnect_timer: any = null;
    private reconnect_attempt = 0;
    // Replaces a socket that stays open but stopped answering (Wi-Fi <-> data switches).
    // Also gives up on a socket stuck connecting (opened while the Wi-Fi was down), which used to block every
    // reconnect: connect() leaves a connecting socket alone.
    private liveness = new LivenessMonitor({
        ping: sendPing,
        onDead: (socket, reason) => {
            if (socket !== this.ws) return;
            connectionLog(this.tag, `tick socket dead (${reason}): replacing it`);
            this.replaceSocket();
        },
    });
    // When live ticks stopped (socket closed, replaced or stale), for the "resumed" log line.
    private interrupted_at = 0;
    private ping_sent_time = 0;
    private history_count = 1000;
    // Candle-history watchdog: a candles request that errors or never answers (rate limit,
    // dropped frame, AlreadySubscribed after a quick asset switch) used to leave the chart
    // empty for good. Ask again a few times until history for the current symbol arrives.
    private candles_watchdog: any = null;
    private candles_retries = 0;

    public active_symbol: string | null = null;
    public active_granularity: number | null = null;
    public is_connected = false;
    public pip_size = 2;
    public tick_history: TTick[] = [];
    private last_tick_at = 0;
    private live_symbol: string | null = null; // the symbol live ticks came in for
    private stale_rounds = 0;
    private freshness_timer: ReturnType<typeof setInterval> | null = null;
    public candle_history: TCandle[] = [];

    private callbacks: TStreamCallbacks = {};
    private tag: string;

    constructor(options?: TDerivStreamOptions) {
        this.tag = options?.tag || 'DerivStream';
        if (options?.symbol) {
            this.active_symbol = options.symbol;
        }
        if (options?.granularity) {
            this.active_granularity = options.granularity;
        }
        if (options?.count) {
            this.history_count = options.count;
        }
        if (options?.callbacks) {
            this.callbacks = { ...options.callbacks };
        }
        if (options?.onTick) {
            const userOnTick = options.onTick;
            this.callbacks.onTick = (tick, pips, allTicks) => userOnTick(tick, allTicks, pips);
        }
        if (options?.onTickHistory) {
            this.callbacks.onTickHistory = options.onTickHistory;
        }
        if (options?.onCandle) {
            this.callbacks.onCandle = options.onCandle;
        }
        if (options?.onCandleHistory) {
            this.callbacks.onCandleHistory = options.onCandleHistory;
        }
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.handleVisibilityChange);
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('online', this.handleOnline);
            // The watchdog saw the connection come back (phones often send no online event).
            window.addEventListener(NETWORK_RESTORED_EVENT, this.handleOnline);
            window.addEventListener(PAGE_WAKE_EVENT, this.handlePageWake);
        }
        this.freshness_timer = setInterval(this.checkFreshness, FRESHNESS_CHECK_MS);
    }

    private isShown = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

    // Ticks were live for the current symbol but stopped.
    private ticksAreStale = (max_age_ms: number) =>
        !!this.active_symbol && this.live_symbol === this.active_symbol && Date.now() - this.last_tick_at > max_age_ms;

    private checkFreshness = () => {
        if (this.is_destroyed || !this.isShown() || !this.ticksAreStale(STALE_TICKS_MS)) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return; // the outage handling has it
        this.stale_rounds += 1;
        // Give the fresh socket a full period before judging it.
        this.last_tick_at = Date.now();
        if (this.stale_rounds === 1) {
            this.markInterrupted(`no ticks for ${this.active_symbol}: replacing the socket`);
            this.replaceSocket();
            return;
        }
        this.stale_rounds = 0;
        connectionLog(this.tag, `still no ticks for ${this.active_symbol}: asking for a page refresh`);
        requestNetworkRefresh();
    };

    public start = () => {
        this.connect();
    };

    public setCallbacks(callbacks: Partial<TStreamCallbacks>) {
        this.callbacks = { ...this.callbacks, ...callbacks };
    }

    public connect = () => {
        if (this.is_destroyed) return;
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        this.clearTimers();

        try {
            this.ws = openDerivSocket();
        } catch (e) {
            this.scheduleReconnect();
            return;
        }

        this.ws.onopen = this.handleOpen;
        this.ws.onmessage = this.handleMessage;
        this.ws.onerror = this.handleError;
        this.ws.onclose = this.handleClose;
        this.liveness.watch(this.ws);
    };

    private markInterrupted = (message: string) => {
        if (this.interrupted_at) return;
        this.interrupted_at = Date.now();
        connectionLog(this.tag, message);
    };

    private handleOpen = () => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.is_connected = true;
        this.reconnect_attempt = 0;
        this.liveness.watch(this.ws);
        this.callbacks.onStatusChange?.(true);

        this.startHeartbeat();

        // Request active symbols if listener attached
        if (this.callbacks.onSymbols) {
            try {
                this.ws.send(JSON.stringify({ active_symbols: 'brief', req_id: 1001 }));
            } catch {
                /* ignore */
            }
        }

        // Resubscribe to active streams
        if (this.active_symbol) {
            this.resubscribe();
        }
    };

    private handleMessage = (event: MessageEvent) => {
        let d: any;
        try {
            d = JSON.parse(event.data);
        } catch {
            return;
        }

        if (!d) return;

        // Heartbeat pong: compute latency
        if (d.msg_type === 'pong' || d.ping === 'pong') {
            if (this.ping_sent_time > 0) {
                const rtt = Math.max(0, performance.now() - this.ping_sent_time);
                this.ping_sent_time = 0;
                const strength: 1 | 2 | 3 | 4 = rtt < 250 ? 4 : rtt < 600 ? 3 : rtt < 1500 ? 2 : 1;
                this.callbacks.onLatency?.(Math.round(rtt), strength);
            }
            return;
        }

        // Active symbols
        if (d.msg_type === 'active_symbols' && d.active_symbols) {
            this.callbacks.onSymbols?.(d.active_symbols);
            return;
        }

        // Ticks History
        if (d.msg_type === 'history' && d.history) {
            const sym = d.echo_req?.ticks_history || this.active_symbol;
            if (sym !== this.active_symbol) return;

            const pips = d.pip_size || d.history.pip_size || this.pip_size;
            this.pip_size = pips;

            const prices: number[] = d.history.prices || [];
            const times: number[] = d.history.times || [];
            const ticks: TTick[] = [];

            for (let i = 0; i < prices.length; i++) {
                ticks.push({
                    epoch: times[i] ?? Math.floor(Date.now() / 1000),
                    quote: typeof prices[i] === 'number' ? prices[i] : parseFloat(prices[i]),
                });
            }

            this.tick_history = ticks;
            this.callbacks.onTickHistory?.(ticks, pips);
            if (this.callbacks.onTick && ticks.length) {
                const last = ticks[ticks.length - 1];
                this.callbacks.onTick(last, pips, this.tick_history);
            }
            return;
        }

        // Live Tick
        if (d.msg_type === 'tick' && d.tick) {
            const sym = d.tick.symbol;
            if (sym !== this.active_symbol) return;

            const pips = d.tick.pip_size || this.pip_size;
            this.pip_size = pips;

            const tick: TTick = {
                epoch: d.tick.epoch,
                quote: typeof d.tick.quote === 'number' ? d.tick.quote : parseFloat(d.tick.quote),
            };

            this.last_tick_at = Date.now();
            this.live_symbol = sym;
            this.stale_rounds = 0;
            if (this.interrupted_at) {
                const seconds = ((Date.now() - this.interrupted_at) / 1000).toFixed(1);
                connectionLog(this.tag, `live ticks for ${sym} resumed after ${seconds}s`);
                this.interrupted_at = 0;
            }

            const last = this.tick_history[this.tick_history.length - 1];
            if (!last || last.epoch < tick.epoch) {
                // Keeps as many ticks as were asked for (at least 1000), so a 1100-tick reader still has 1100 after the first live tick.
                this.tick_history = [...this.tick_history.slice(-(Math.max(this.history_count, 1000) - 1)), tick];
            }

            this.callbacks.onTick?.(tick, pips, this.tick_history);
            return;
        }

        // A failed candles request: retry it rather than leave the chart empty.
        if (d.error && d.echo_req?.style === 'candles') {
            const sym = d.echo_req?.ticks_history;
            if (sym === this.active_symbol && Number(d.echo_req?.granularity) === this.active_granularity) {
                this.armCandlesWatchdog(CANDLES_ERROR_RETRY_MS);
            }
            return;
        }

        // Candles History
        if (d.msg_type === 'candles' && Array.isArray(d.candles)) {
            const sym = d.echo_req?.ticks_history || this.active_symbol;
            if (sym !== this.active_symbol) return;
            const gran = d.echo_req?.granularity;
            // A late answer for the previous timeframe must not replace the current one.
            if (gran != null && this.active_granularity != null && Number(gran) !== this.active_granularity) return;
            this.clearCandlesWatchdog();

            const candles: TCandle[] = d.candles.map((c: any) => ({
                epoch: Number(c.epoch),
                open: parseFloat(c.open),
                high: parseFloat(c.high),
                low: parseFloat(c.low),
                close: parseFloat(c.close),
            }));

            this.callbacks.onCandleHistory?.(candles);
            return;
        }

        // Live OHLC Candle Update
        if (d.msg_type === 'ohlc' && d.ohlc) {
            const sym = d.ohlc.symbol;
            if (sym !== this.active_symbol) return;

            const candle: TCandle = {
                epoch: Number(d.ohlc.open_time || d.ohlc.epoch),
                open: parseFloat(d.ohlc.open),
                high: parseFloat(d.ohlc.high),
                low: parseFloat(d.ohlc.low),
                close: parseFloat(d.ohlc.close),
            };

            this.callbacks.onCandle?.(candle);
            return;
        }
    };

    private handleError = () => {
        this.is_connected = false;
        this.callbacks.onStatusChange?.(false);
        this.scheduleReconnect();
    };

    private handleClose = () => {
        this.markInterrupted('tick socket closed: reconnecting');
        this.is_connected = false;
        this.liveness.stop();
        this.callbacks.onStatusChange?.(false);
        this.scheduleReconnect();
    };

    // Growing gaps between retries; nothing is planned while the device is offline (handleOnline retries).
    private scheduleReconnect = () => {
        if (this.is_destroyed || this.reconnect_timer) return;
        this.clearTimers();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnect_attempt, RECONNECT_DELAYS_MS.length - 1)];
        this.reconnect_attempt += 1;
        this.reconnect_timer = setTimeout(() => {
            this.reconnect_timer = null;
            this.connect();
        }, delay);
    };

    // Drops a dead socket without waiting for the browser to notice, then connects a fresh one.
    private replaceSocket = () => {
        if (this.is_destroyed) return;
        const old = this.ws;
        this.ws = null;
        this.liveness.stop();
        if (old) {
            old.onopen = null;
            old.onmessage = null;
            old.onerror = null;
            old.onclose = null;
            try {
                old.close();
            } catch {
                /* ignore */
            }
        }
        this.is_connected = false;
        this.callbacks.onStatusChange?.(false);
        this.clearTimers();
        this.connect();
    };

    private handleOnline = () => {
        if (this.is_destroyed) return;
        if (this.ticksAreStale(RESUME_STALE_MS)) {
            this.markInterrupted('connection back but ticks are old: replacing the socket');
            this.replaceSocket();
            return;
        }
        if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
            this.connect();
        } else {
            this.liveness.probe();
        }
    };

    // Chrome paused/restored the page or the network switched (see page-lifecycle.ts): old ticks or a socket that
    // does not answer quickly means a new socket, which subscribes again to the current streams.
    private handlePageWake = () => {
        if (this.is_destroyed) return;
        if (this.ticksAreStale(RESUME_STALE_MS)) {
            this.markInterrupted('page woke with old ticks: replacing the socket');
            this.replaceSocket();
            return;
        }
        if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
            this.connect();
        } else {
            this.liveness.probe(WAKE_PONG_TIMEOUT_MS);
        }
    };

    private startHeartbeat = () => {
        if (this.ping_timer) clearInterval(this.ping_timer);
        this.ping_timer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ping_sent_time = performance.now();
                try {
                    this.ws.send(JSON.stringify({ ping: 1 }));
                } catch {
                    /* ignore */
                }
            }
        }, 25000);
    };

    private handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            if (this.ticksAreStale(RESUME_STALE_MS)) {
                this.markInterrupted('page shown with old ticks: replacing the socket');
                this.replaceSocket();
                return;
            }
            if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
                this.connect();
            } else {
                this.liveness.probe();
            }
        }
    };

    private clearTimers = () => {
        if (this.ping_timer) {
            clearInterval(this.ping_timer);
            this.ping_timer = null;
        }
        if (this.reconnect_timer) {
            clearTimeout(this.reconnect_timer);
            this.reconnect_timer = null;
        }
        if (this.sync_timer) {
            clearTimeout(this.sync_timer);
            this.sync_timer = null;
        }
        this.clearCandlesWatchdog();
    };

    private clearCandlesWatchdog = () => {
        if (this.candles_watchdog) {
            clearTimeout(this.candles_watchdog);
            this.candles_watchdog = null;
        }
    };

    private sendCandlesRequest = (symbol: string, granularity: number) => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.ws.send(
            JSON.stringify({
                ticks_history: symbol,
                style: 'candles',
                granularity,
                count: 1500,
                end: 'latest',
                subscribe: 1,
            })
        );
        this.armCandlesWatchdog(CANDLES_TIMEOUT_MS);
    };

    private armCandlesWatchdog = (delay: number) => {
        this.clearCandlesWatchdog();
        const symbol = this.active_symbol;
        const granularity = this.active_granularity;
        if (!symbol || !granularity || this.candles_retries >= CANDLES_MAX_RETRIES) return;
        this.candles_watchdog = setTimeout(() => {
            this.candles_watchdog = null;
            if (this.is_destroyed || this.active_symbol !== symbol || this.active_granularity !== granularity) return;
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
            this.candles_retries += 1;
            try {
                this.ws.send(JSON.stringify({ forget_all: 'candles' }));
                this.sendCandlesRequest(symbol, granularity);
            } catch {
                /* ignore */
            }
        }, delay);
    };

    // Every (re)subscription goes through one sync: forget this socket's tick (and candle) streams, then, a moment
    // later, subscribe to the current symbol once. Reconnecting used to subscribe from several places at once (the
    // socket's own open handler, and the stores reacting to the account socket reopening), each sending its own
    // forget_all and then its own subscribe, so the forgets all went first and the subscriptions piled up (three
    // copies of every stream after one Wi-Fi drop). Calls that come close together now share one subscribe.
    private sync_timer: ReturnType<typeof setTimeout> | null = null;

    private syncSubscriptions = (with_candles: boolean) => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.active_symbol) return;
        try {
            this.ws.send(JSON.stringify({ forget_all: 'ticks' }));
            if (with_candles && this.active_granularity) this.ws.send(JSON.stringify({ forget_all: 'candles' }));
        } catch {
            /* the close handler reconnects */
        }
        this.sync_with_candles = this.sync_with_candles || with_candles;
        if (this.sync_timer) clearTimeout(this.sync_timer);
        const socket = this.ws;
        this.sync_timer = setTimeout(() => {
            this.sync_timer = null;
            const candles = this.sync_with_candles;
            this.sync_with_candles = false;
            const sym = this.active_symbol;
            const gran = this.active_granularity;
            if (this.is_destroyed || this.ws !== socket || socket.readyState !== WebSocket.OPEN || !sym) return;
            try {
                socket.send(
                    JSON.stringify({
                        ticks_history: sym,
                        count: this.history_count || 1000,
                        end: 'latest',
                        style: 'ticks',
                    })
                );
                socket.send(JSON.stringify({ ticks: sym, subscribe: 1 }));
                if (candles && gran) {
                    this.candles_retries = 0;
                    this.sendCandlesRequest(sym, gran);
                }
            } catch {
                /* the close handler reconnects */
            }
        }, 100);
    };

    private sync_with_candles = false;

    public subscribeTicks = (
        symbol: string,
        onTick?: (tick: TTick, pip_size: number) => void,
        onHistory?: (ticks: TTick[], pip_size: number) => void
    ) => {
        if (!symbol) return;
        this.active_symbol = symbol;
        if (onTick) this.callbacks.onTick = onTick;
        if (onHistory) this.callbacks.onTickHistory = onHistory;

        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            // Subscribed from handleOpen once the socket opens.
            this.connect();
            return;
        }
        this.syncSubscriptions(false);
    };

    public subscribeCandles = (
        symbol: string,
        granularity: number,
        onCandle?: (candle: TCandle) => void,
        onHistory?: (candles: TCandle[]) => void
    ) => {
        if (!symbol) return;
        this.active_symbol = symbol;
        this.active_granularity = granularity;
        if (onCandle) this.callbacks.onCandle = onCandle;
        if (onHistory) this.callbacks.onCandleHistory = onHistory;

        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.connect();
            return;
        }

        this.clearCandlesWatchdog();
        this.syncSubscriptions(true);
    };

    public resubscribe = () => {
        this.syncSubscriptions(true);
    };

    public requestActiveSymbols = (callback: (symbols: any[]) => void) => {
        this.callbacks.onSymbols = callback;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
                this.ws.send(JSON.stringify({ active_symbols: 'brief', req_id: 1001 }));
            } catch {
                /* ignore */
            }
        } else {
            this.connect();
        }
    };

    public unsubscribe = (type: 'ticks' | 'candles' | 'all' = 'all') => {
        if (type !== 'ticks') this.clearCandlesWatchdog();
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        try {
            if (type === 'ticks' || type === 'all') {
                this.ws.send(JSON.stringify({ forget_all: 'ticks' }));
            }
            if (type === 'candles' || type === 'all') {
                this.ws.send(JSON.stringify({ forget_all: 'candles' }));
            }
        } catch {
            /* ignore */
        }
    };

    public destroy = () => {
        this.is_destroyed = true;
        this.clearTimers();
        if (this.freshness_timer) clearInterval(this.freshness_timer);
        this.freshness_timer = null;
        this.liveness.stop();
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.handleVisibilityChange);
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('online', this.handleOnline);
            window.removeEventListener(NETWORK_RESTORED_EVENT, this.handleOnline);
            window.removeEventListener(PAGE_WAKE_EVENT, this.handlePageWake);
        }
        if (this.ws) {
            this.unsubscribe('all');
            this.ws.onopen = null;
            this.ws.onmessage = null;
            this.ws.onerror = null;
            this.ws.onclose = null;
            try {
                this.ws.close();
            } catch {
                /* ignore */
            }
            this.ws = null;
        }
    };
}
