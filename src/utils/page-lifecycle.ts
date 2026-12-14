// One "the page is awake again" signal for every live connection of the app.
//
// Chrome on Android handles a page very differently from Firefox and desktop Chrome when the phone changes network
// or the user leaves the browser for a moment (e.g. to turn Wi-Fi off in Settings):
// - it pauses ("freezes") the page: no timers, no socket events, no `online`/`offline` events while it is paused;
// - it can keep the page in the back/forward cache and restore it later, its sockets closed underneath it;
// - it switches the network under open sockets (Wi-Fi <-> mobile data) without any `offline` event, so a socket
//   can look open while nothing can reach it any more.
// When the page runs again, the events the app relied on (`online`, a socket `close`) may have been missed for
// good, and a socket that "looks open" can wait a long time before anyone notices it is dead.
//
// This module turns every sign that the page is running again (resume after a freeze, restore from the
// back/forward cache, shown again, the network switched, or a long gap between timer runs: the page was asleep)
// into one PAGE_WAKE_EVENT. Each socket owner then checks its socket at once, replacing it if it is down or does
// not answer a ping within WAKE_PONG_TIMEOUT_MS, and subscribes again on the new one.

import { connectionLog } from './connection-log';

export const PAGE_WAKE_EVENT = 'app:page-wake';

/** How long a socket gets to answer the ping sent when the page wakes, before it is replaced. */
export const WAKE_PONG_TIMEOUT_MS = 4000;

/** Timer runs further apart than this mean the page was paused (frozen or asleep) in between. */
export const SLEEP_GAP_MS = 10000;
const TICK_MS = 2000;
/** Several signs usually come together (resume, shown, network change): one wake for all of them. */
const COALESCE_MS = 300;

export type TPageWake = { reason: string; away_ms: number };

let is_started = false;

/** Starts watching the page's lifecycle. Safe to call more than once. Returns a function that stops it. */
export const startPageLifecycle = () => {
    if (is_started || typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
    is_started = true;

    let hidden_at = document.visibilityState === 'hidden' ? Date.now() : 0;
    let frozen_at = 0;
    let last_tick = Date.now();
    let pending: { reasons: string[]; away_ms: number } | null = null;
    let pending_timer: ReturnType<typeof setTimeout> | null = null;

    const wake = (reason: string, away_ms = 0) => {
        if (!pending) pending = { reasons: [], away_ms: 0 };
        if (!pending.reasons.includes(reason)) pending.reasons.push(reason);
        pending.away_ms = Math.max(pending.away_ms, away_ms);
        if (pending_timer) return;
        pending_timer = setTimeout(() => {
            const detail: TPageWake = { reason: pending?.reasons.join(', ') ?? reason, away_ms: pending?.away_ms ?? 0 };
            pending = null;
            pending_timer = null;
            const away = detail.away_ms ? ` after ${(detail.away_ms / 1000).toFixed(1)}s away` : '';
            connectionLog('page', `awake (${detail.reason})${away}: checking every connection`);
            window.dispatchEvent(new CustomEvent<TPageWake>(PAGE_WAKE_EVENT, { detail }));
        }, COALESCE_MS);
    };

    const onFreeze = () => {
        frozen_at = Date.now();
        connectionLog('page', 'Chrome paused the page (freeze)');
    };
    const onResume = () => {
        const away_ms = frozen_at ? Date.now() - frozen_at : 0;
        frozen_at = 0;
        wake('resumed after a pause', away_ms);
    };
    const onPageShow = (event: PageTransitionEvent) => {
        if (event.persisted) wake('restored from the back/forward cache');
    };
    const onVisibility = () => {
        if (document.visibilityState === 'hidden') {
            hidden_at = Date.now();
            return;
        }
        const away_ms = hidden_at ? Date.now() - hidden_at : 0;
        hidden_at = 0;
        wake('shown again', away_ms);
    };
    const onOnline = () => wake('online');
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    const onNetworkChange = () => wake('network changed');

    // Timers stop while the page is paused: a long gap between two runs means it was, even when Chrome sent no
    // freeze/resume events (the phone slept, or the tab was throttled hard in the background).
    const tick = setInterval(() => {
        const now = Date.now();
        const gap = now - last_tick;
        last_tick = now;
        if (gap > SLEEP_GAP_MS && document.visibilityState === 'visible') wake('timers were paused', gap);
    }, TICK_MS);

    document.addEventListener('freeze', onFreeze);
    document.addEventListener('resume', onResume);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    connection?.addEventListener('change', onNetworkChange);

    return () => {
        is_started = false;
        clearInterval(tick);
        if (pending_timer) clearTimeout(pending_timer);
        document.removeEventListener('freeze', onFreeze);
        document.removeEventListener('resume', onResume);
        window.removeEventListener('pageshow', onPageShow);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('online', onOnline);
        connection?.removeEventListener('change', onNetworkChange);
    };
};
