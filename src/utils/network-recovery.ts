// What the site does when the internet connection drops and comes back.
//
// Phones often don't tell the browser that the connection is gone: with mobile data on but no signal, or with a
// data bundle used up, `navigator.onLine` stays true and no `offline`/`online` events fire. So the site checks
// for itself. When the market socket closes, a code chunk fails to load or the browser does report offline, it
// asks the site's own server for a tiny file every few seconds. A failed request means the connection is down;
// the first success after that means it is back:
// - no bot running: the page refreshes, which reconnects every tab and reloads anything that failed. Refreshes are
//   spaced out (RELOAD_GAP_MS) so a connection that keeps coming and going can't loop them: one that comes too soon
//   after the last is put off until the gap is over, never dropped;
// - a bot running (or a contract still open): the page is left alone, since a refresh would stop the bot. The
//   sockets are told to reconnect now, NETWORK_RESTORED_EVENT tells the other parts (such as the DTrader tab) to
//   reconnect, and a banner offers the refresh.
// If the server answers all along but the market socket stayed closed past a short grace period (typically the
// phone moved from Wi-Fi to mobile data, which reports no outage), the socket reconnects by itself (see
// connection-recovery.ts) and the page refreshes once it has: parts of the page still hold the old connection.

import { connectionLog } from './connection-log';
import { debugLog } from './debug-console';
import { PAGE_WAKE_EVENT } from './page-lifecycle';

export const NETWORK_RESTORED_EVENT = 'app:network-restored';
export const HEARTBEAT_URL = '/ping.txt';

export const CLOSED_GRACE_MS = 4000;
export const POLL_MS = 3000;
export const SLOW_POLL_MS = 6000;
export const SLOW_POLL_AFTER_MS = 60_000;
export const SOCKET_CHECK_MS = 15_000;
export const HEARTBEAT_TIMEOUT_MS = 6000;
// A drop this short that left the market socket open broke nothing, so it needs no refresh.
export const BLIP_MS = 5000;
// Refreshes for the network are at least this far apart, so a connection that keeps flapping can't loop them.
export const RELOAD_GAP_MS = 20_000;
/** After reconnecting in place, how long the market socket gets to reopen before the page is refreshed instead. */
export const VERIFY_MS = 10_000;
const RELOAD_KEY = 'network_reload_at';

/** online: all good; checking: something failed and the server is being asked; offline: the connection is down;
 * restored: it came back while a bot ran, so the page was not refreshed. */
export type TNetworkState = 'online' | 'checking' | 'offline' | 'restored';

/** Asks the site's own server for a tiny file. The no-cache header makes the service worker pass it to the network,
 * and no-store keeps the browser cache out of it, so only a real answer from the server counts. */
export const checkConnection = (timeout_ms = HEARTBEAT_TIMEOUT_MS): Promise<boolean> => {
    if (typeof fetch !== 'function') return Promise.resolve(typeof navigator === 'undefined' || navigator.onLine);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>(resolve => {
        timer = setTimeout(() => {
            controller?.abort();
            resolve(false);
        }, timeout_ms);
    });
    const request = fetch(`${HEARTBEAT_URL}?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache' },
        signal: controller?.signal,
    }).then(
        response => response.ok,
        () => false
    );
    return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
};

/** Claims the right to refresh for the network now; false if the last such refresh was too recent. */
export const claimNetworkReload = (now = Date.now()): boolean => {
    try {
        const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
        if (now - last < RELOAD_GAP_MS) return false;
        window.sessionStorage.setItem(RELOAD_KEY, String(now));
        return true;
    } catch {
        // Without storage there is no loop guard: leave the page alone and let the banner offer the refresh.
        return false;
    }
};

/** How long until a refresh for the network is allowed again (0: now), or null without storage (no loop guard). */
export const getNetworkReloadWait = (now = Date.now()): number | null => {
    try {
        const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
        return Math.max(0, RELOAD_GAP_MS - (now - last));
    } catch {
        return null;
    }
};

// Whether a refresh now would interrupt something. The layout sets it once the stores exist.
let busy_check: () => boolean = () => false;
export const setNetworkBusyCheck = (check: () => boolean) => {
    busy_check = check;
};
// Other things that must not be interrupted by a refresh (e.g. the Multi-Digit Matches bot while it trades).
const extra_busy_checks = new Set<() => boolean>();
/** Adds a check; returns a function that removes it. */
export const addNetworkBusyCheck = (check: () => boolean) => {
    extra_busy_checks.add(check);
    return () => {
        extra_busy_checks.delete(check);
    };
};
export const isNetworkRefreshBlocked = () => busy_check() || [...extra_busy_checks].some(check => check());

type TSubscription = { unsubscribe: () => void };
type TStatusSource = { subscribe: (listener: (status: string) => void) => TSubscription };

export type TNetworkRecoveryOptions = {
    /** A refresh now would interrupt something (a running bot). Defaults to the check set by setNetworkBusyCheck. */
    isBusy?: () => boolean;
    reload?: () => void;
    heartbeat?: () => Promise<boolean>;
    /** The market socket's status stream ('opened' / 'closed' / 'unknown'). */
    connection_status?: TStatusSource;
    /** Reconnects the sockets now instead of waiting for their next retry. */
    reconnect?: () => void;
    closed_grace_ms?: number;
    poll_ms?: number;
};

export class NetworkWatchdog {
    state: TNetworkState = 'online';
    private readonly listeners = new Set<(state: TNetworkState) => void>();
    private readonly isBusy: () => boolean;
    private readonly reload: () => void;
    private readonly heartbeat: () => Promise<boolean>;
    private readonly closed_grace_ms: number;
    private readonly poll_ms: number;
    private socket_open = true;
    // The market socket stayed closed past the grace period while the server answered: refresh once it reopens.
    private socket_dropped = false;
    private reload_timer: ReturnType<typeof setTimeout> | null = null;
    /** A refresh is planned (the last one was too recent): the banner says it is coming. */
    reload_pending = false;
    // The socket closed during this outage, so its return needs the connections renewed (in place).
    private broke_something = false;
    // Something broke that only a refresh mends (a chunk failed, the page loaded offline, live data stayed stale).
    private needs_reload = false;
    private verify_timer: ReturnType<typeof setTimeout> | null = null;
    private down_since = 0;
    private outage_count = 0;
    private is_checking = false;
    private is_stopped = true;
    private check_timer: ReturnType<typeof setTimeout> | null = null;
    private subscription: TSubscription | null = null;

    constructor(private readonly options: TNetworkRecoveryOptions = {}) {
        this.isBusy = options.isBusy ?? isNetworkRefreshBlocked;
        this.reload = options.reload ?? (() => window.location.reload());
        this.heartbeat = options.heartbeat ?? (() => checkConnection());
        this.closed_grace_ms = options.closed_grace_ms ?? CLOSED_GRACE_MS;
        this.poll_ms = options.poll_ms ?? POLL_MS;
    }

    start() {
        this.is_stopped = false;
        window.addEventListener('offline', this.onOffline);
        window.addEventListener('online', this.onOnline);
        document.addEventListener('visibilitychange', this.onVisibilityChange);
        window.addEventListener(PAGE_WAKE_EVENT, this.onPageWake);
        this.subscription = this.options.connection_status?.subscribe(this.onSocketStatus) ?? null;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) this.goOffline();
    }

    stop() {
        this.is_stopped = true;
        this.clearTimer();
        this.cancelReload();
        this.cancelVerify();
        window.removeEventListener('offline', this.onOffline);
        window.removeEventListener('online', this.onOnline);
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
        window.removeEventListener(PAGE_WAKE_EVENT, this.onPageWake);
        this.subscription?.unsubscribe();
        this.subscription = null;
        this.listeners.clear();
    }

    subscribe(listener: (state: TNetworkState) => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /** Something failed to load. `broken`: it stays broken until a refresh (e.g. a code chunk), so refresh once
     * the connection is back even after a short drop. */
    suspect(broken = false) {
        if (broken) this.needs_reload = true;
        if (this.state === 'offline') return;
        this.clearTimer();
        this.check(true);
    }

    /** Live data stopped even though the connection looks fine, and reconnecting did not bring it back: refresh
     * the page as after an outage (not while a bot runs). While offline, the return refreshes anyway. */
    requestRefresh() {
        if (this.is_stopped) return;
        if (this.state === 'offline') {
            this.needs_reload = true;
            return;
        }
        this.refreshForNetwork(true);
    }

    /** The banner was closed: forget the refresh it offered. */
    dismiss() {
        this.cancelReload();
        if (this.state === 'restored') this.setState('online');
    }

    private setState(state: TNetworkState) {
        if (this.state === state) return;
        connectionLog('network', `${this.state} -> ${state}`);
        this.state = state;
        this.listeners.forEach(listener => listener(state));
    }

    private clearTimer() {
        if (this.check_timer) clearTimeout(this.check_timer);
        this.check_timer = null;
    }

    private schedule(delay: number) {
        this.clearTimer();
        this.check_timer = setTimeout(() => {
            this.check_timer = null;
            this.check();
        }, delay);
    }

    private checkNow() {
        this.clearTimer();
        this.check(true);
    }

    private onOffline = () => this.goOffline();

    private onOnline = () => {
        if (this.state === 'offline' || !this.socket_open) this.checkNow();
    };

    private onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') return;
        if (this.state === 'offline' || !this.socket_open) this.checkNow();
    };

    // The page ran again after a pause or a network switch, when no `online` event may come: ask the server now if
    // anything looked down. Sockets that look open but are dead are found by their owners' quick pings (see
    // page-lifecycle.ts), and their closing brings the check here.
    private onPageWake = () => {
        if (this.state === 'offline' || !this.socket_open) this.checkNow();
    };

    private onSocketStatus = (status: string) => {
        if (status === 'opened' || status === 'closed') debugLog('network', `market socket ${status}`);
        if (status === 'opened') {
            this.socket_open = true;
            // The socket got through, so the connection is probably back: confirm it now.
            if (this.state === 'offline') {
                this.checkNow();
                return;
            }
            if (!this.is_checking) this.clearTimer();
            if (this.socket_dropped) {
                // Back after a real drop: refresh so that every part of the page picks up the new connection.
                this.socket_dropped = false;
                this.refreshForNetwork();
            }
            return;
        }
        if (status !== 'closed') return;
        this.socket_open = false;
        if (this.state === 'offline') {
            this.broke_something = true;
        } else if (!this.is_checking) {
            // Sockets also close for reasons other than the network (server restarts, switching accounts) and
            // reopen within a moment: only a socket that stays closed is worth asking about.
            this.schedule(this.closed_grace_ms);
        }
    };

    private async check(force = false) {
        if (this.is_checking || this.is_stopped) return;
        // Nothing is wrong any more (the socket reopened during the wait).
        if (!force && this.state !== 'offline' && this.socket_open) return;
        // The socket stayed closed past the grace period: whatever the server says, it had to be replaced.
        if (!this.socket_open && this.state !== 'offline') this.socket_dropped = true;
        this.is_checking = true;
        const outage = this.outage_count;
        if (this.state === 'online') this.setState('checking');
        const is_up = await this.heartbeat();
        debugLog('network', `server check: ${is_up ? 'answered' : 'no answer'}`);
        this.is_checking = false;
        if (this.is_stopped) return;

        if (!is_up || outage !== this.outage_count) {
            // Down, or it dropped while the server was being asked (that answer is out of date): keep asking.
            this.goOffline();
            return;
        }
        if (this.state === 'offline') {
            this.onRestored();
            return;
        }
        if (this.state === 'checking') {
            this.broke_something = false;
            this.setState('online');
            if (this.needs_reload) {
                // A chunk failed during a blip that is already over: refresh now.
                this.needs_reload = false;
                this.refreshForNetwork(true);
                return;
            }
        }
        if (this.socket_dropped && this.socket_open) {
            // It already reopened while the server was being asked.
            this.socket_dropped = false;
            this.refreshForNetwork();
            return;
        }
        // The server answers but the market socket is still closed: it keeps retrying by itself, and the page
        // refreshes once it reopens. Look again later in case the connection drops while the socket is down (it
        // would not close a second time to tell us).
        if (!this.socket_open) this.schedule(SOCKET_CHECK_MS);
    }

    private goOffline() {
        if (this.is_stopped) return;
        // Dropped again before a planned refresh: the next return plans it anew.
        this.cancelReload();
        this.cancelVerify();
        if (this.state !== 'offline') {
            this.outage_count += 1;
            this.down_since = Date.now();
            if (!this.socket_open) this.broke_something = true;
            this.setState('offline');
        }
        if (this.is_checking) return; // the running check plans the next one
        const elapsed = Date.now() - this.down_since;
        this.schedule(elapsed >= SLOW_POLL_AFTER_MS ? Math.max(this.poll_ms, SLOW_POLL_MS) : this.poll_ms);
    }

    private onRestored() {
        const hard = this.needs_reload;
        const needs_refresh =
            hard ||
            this.broke_something ||
            this.socket_dropped ||
            !this.socket_open ||
            Date.now() - this.down_since >= BLIP_MS;
        this.broke_something = false;
        this.needs_reload = false;
        this.socket_dropped = false;
        if (!needs_refresh) {
            this.setState('online');
            return;
        }
        this.refreshForNetwork(hard);
    }

    /**
     * The connection is back after something broke. Like DTrader, the page first renews its connections in place
     * (sockets reconnect and resubscribe, every tab keeps working) and is refreshed only when that fails: the
     * market socket has not reopened after VERIFY_MS, live data stays stale, or something broke that only a
     * refresh mends (`hard`). Never refreshed while a bot runs.
     */
    private refreshForNetwork(hard = false) {
        if (!hard && !this.isBusy()) {
            this.setState('online');
            this.renewConnections();
            this.cancelVerify();
            this.verify_timer = setTimeout(() => {
                this.verify_timer = null;
                if (this.is_stopped || this.state === 'offline' || this.socket_open) return;
                debugLog('network', `market socket still closed ${VERIFY_MS / 1000}s after reconnecting`);
                this.refreshForNetwork(true);
            }, VERIFY_MS);
            return;
        }
        if (!this.isBusy()) {
            if (claimNetworkReload()) {
                debugLog('network', 'refreshing the page');
                this.setState('online');
                this.reload();
                return;
            }
            debugLog('network', 'refreshed too recently: waiting before the next refresh');
            // The last refresh was too recent: refresh once the gap is over.
            const wait = getNetworkReloadWait();
            if (wait !== null) this.planReload(wait);
        }
        this.setState('restored');
        this.renewConnections();
    }

    private renewConnections() {
        debugLog('network', 'reconnecting in place');
        this.options.reconnect?.();
        window.dispatchEvent(new Event(NETWORK_RESTORED_EVENT));
    }

    private cancelVerify() {
        if (this.verify_timer) clearTimeout(this.verify_timer);
        this.verify_timer = null;
    }

    private planReload(delay: number) {
        this.cancelReload();
        this.reload_pending = true;
        this.reload_timer = setTimeout(
            () => {
                this.reload_timer = null;
                this.reload_pending = false;
                if (this.is_stopped || this.state !== 'restored') return;
                if (this.isBusy()) return; // a bot started meanwhile: the banner still offers the refresh
                if (claimNetworkReload()) {
                    this.setState('online');
                    this.reload();
                }
            },
            Math.max(delay, 500)
        );
    }

    private cancelReload() {
        if (this.reload_timer) clearTimeout(this.reload_timer);
        this.reload_timer = null;
        this.reload_pending = false;
    }
}

let active_watchdog: NetworkWatchdog | null = null;
const state_listeners = new Set<(state: TNetworkState) => void>();
const notify = (state: TNetworkState) => state_listeners.forEach(listener => listener(state));

/** Starts watching the connection; returns a function that stops it. */
export const startNetworkRecovery = (options: TNetworkRecoveryOptions = {}) => {
    active_watchdog?.stop();
    const watchdog = new NetworkWatchdog(options);
    active_watchdog = watchdog;
    watchdog.subscribe(notify);
    watchdog.start();
    return () => {
        watchdog.stop();
        if (active_watchdog !== watchdog) return;
        active_watchdog = null;
        notify('online');
    };
};

export const getNetworkState = (): TNetworkState => active_watchdog?.state ?? 'online';

/** The connection is back and the page refreshes by itself in a moment (see NetworkWatchdog.reload_pending). */
export const isNetworkReloadPending = () => !!active_watchdog?.reload_pending;

/** Calls `listener` whenever the connection state changes (for the banner and the welcome screen). */
export const onNetworkStateChange = (listener: (state: TNetworkState) => void) => {
    state_listeners.add(listener);
    return () => {
        state_listeners.delete(listener);
    };
};

/** Reports a failure that may come from the connection (see NetworkWatchdog.suspect). Returns false when nothing
 * is watching the connection. */
export const reportConnectionProblem = (broken = false): boolean => {
    if (!active_watchdog) return false;
    active_watchdog.suspect(broken);
    return true;
};

export const dismissNetworkRestored = () => active_watchdog?.dismiss();

/** Live data stopped and a fresh connection did not bring it back (see DerivStream): refresh the page when safe.
 * Returns false when nothing is watching the connection. */
export const requestNetworkRefresh = (): boolean => {
    if (!active_watchdog) return false;
    active_watchdog.requestRefresh();
    return true;
};

/** Calls `listener` when the connection came back but the page was not refreshed. */
export const onNetworkRestored = (listener: () => void) => {
    window.addEventListener(NETWORK_RESTORED_EVENT, listener);
    return () => window.removeEventListener(NETWORK_RESTORED_EVENT, listener);
};
