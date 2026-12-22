// On-phone console for diagnosing problems (phones have no F12). Opening the site with ?debug=1 turns it on for that
// tab, including the refreshes the app does by itself after a drop; ?debug=0 turns it off. The console code is
// only downloaded when it is turned on.
import { describeEntry, readTrail, TTrail } from './debug-trail';

const DEBUG_KEY = 'debug_console';

const readFlag = (): boolean => {
    try {
        const param = new URLSearchParams(window.location.search).get('debug');
        if (param === '1') window.sessionStorage.setItem(DEBUG_KEY, '1');
        if (param === '0') window.sessionStorage.removeItem(DEBUG_KEY);
        return window.sessionStorage.getItem(DEBUG_KEY) === '1';
    } catch {
        return false;
    }
};

let is_debug: boolean | null = null;

export const isDebugMode = (): boolean => {
    if (is_debug === null) is_debug = readFlag();
    return is_debug;
};

// A test for the on-phone console: ?debug=1&outside=off opens the site without the outside scripts (Google Tag
// Manager, Hotjar, Survicate, LiveChat, Google's sign-in scripts, Datadog), to see whether one of them is what
// stops the page after a network switch; ?outside=on brings them back. Kept for the tab's own reloads, like debug.
const OUTSIDE_KEY = 'debug_outside_off';
let is_outside_off: boolean | null = null;

// ?<name>=off turns a test on for the tab (kept across its own reloads), ?<name>=on turns it off.
const readTestFlag = (name: string, key: string): boolean => {
    try {
        const param = new URLSearchParams(window.location.search).get(name);
        if (param === 'off') window.sessionStorage.setItem(key, '1');
        if (param === 'on') window.sessionStorage.removeItem(key);
        return window.sessionStorage.getItem(key) === '1';
    } catch {
        return false;
    }
};

/** True while testing without the outside scripts (only in debug mode). */
export const areOutsideScriptsOff = (): boolean => {
    if (!isDebugMode()) return false;
    if (is_outside_off === null) is_outside_off = readTestFlag('outside', OUTSIDE_KEY);
    return is_outside_off;
};

// A second test: ?debug=1&chat=off opens the site without the community chat's live connection (Firebase), which
// a returning chat user opens in the background on every page load; ?chat=on brings it back. Together with
// outside=off it tells whether the page freezing after a Wi-Fi drop comes from Firebase, an outside script, or
// the site's own code.
// A third: ?debug=1&fix=off opens the site without the freeze fix (network-event-priority.ts), to see whether the
// freeze after a Wi-Fi drop comes back without it; ?fix=on brings it back.
const FIX_KEY = 'debug_fix_off';
let is_fix_off: boolean | null = null;

/** True while testing without the freeze fix (only in debug mode). */
export const isFixTestOff = (): boolean => {
    if (!isDebugMode()) return false;
    if (is_fix_off === null) is_fix_off = readTestFlag('fix', FIX_KEY);
    return is_fix_off;
};

const CHAT_KEY = 'debug_chat_off';
let is_chat_off: boolean | null = null;

/** True while testing without the chat's connection (only in debug mode). */
export const isChatTestOff = (): boolean => {
    if (!isDebugMode()) return false;
    if (is_chat_off === null) is_chat_off = readTestFlag('chat', CHAT_KEY);
    return is_chat_off;
};

const time = () => new Date().toTimeString().slice(0, 8);

// Steps logged before the console has loaded, shown once it opens.
let early: string[] | null = [];

// Black box: the latest lines are also saved on the phone (localStorage survives closing the tab from Recents),
// across the page's own refreshes, so a page that froze can be reopened with ?debug=1 and still show what happened
// just before. The time of the last sign of life is saved every second next to it.
const BOX_KEY = 'debug_blackbox';
const ALIVE_KEY = 'debug_alive_at';
const BOX_SIZE = 300;
let box: string[] = [];
let box_dirty = false;
// Set once the lines saved by the previous load are back in the box: saving before that would wipe them.
let box_ready = false;

const saveBox = () => {
    try {
        window.localStorage.setItem(ALIVE_KEY, time());
        if (!box_dirty) return;
        box_dirty = false;
        window.localStorage.setItem(BOX_KEY, JSON.stringify(box));
    } catch {
        /* storage full or blocked */
    }
};

/** Writes a recovery step to the console, only in debug mode. */
export const debugLog = (area: string, message: string) => {
    if (!isDebugMode()) return;
    const line = `${time()} [${area}] ${message}`;
    box.push(line);
    if (box.length > BOX_SIZE) box.shift();
    box_dirty = true;
    // Saved at once, not at the next second: when the page's code gets stuck, the lines written just before it
    // (what it was doing) would otherwise be lost with it.
    if (box_ready) saveBox();
    if (early) early.push(line);
    else console.info(line); // eslint-disable-line no-console
};

/** Says so in the log, and returns true, when an outside script is left out for the test without them. */
export const skipOutsideScript = (name: string): boolean => {
    if (!areOutsideScriptsOff()) return false;
    debugLog('outside', `${name} not loaded (test without outside scripts)`);
    return true;
};

/** The saved lines from earlier loads of the page and the last time it showed a sign of life. */
export const readBlackBox = (): { lines: string[]; alive_at: string } => {
    try {
        const saved = JSON.parse(window.localStorage.getItem(BOX_KEY) || '[]');
        return {
            lines: Array.isArray(saved) ? saved.map(String).slice(-BOX_SIZE) : [],
            alive_at: window.localStorage.getItem(ALIVE_KEY) || '',
        };
    } catch {
        return { lines: [], alive_at: '' };
    }
};

const describe = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return String(target);
    const id = target.id ? `#${target.id}` : '';
    const cls = typeof target.className === 'string' ? target.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${target.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ''}`;
};

const ALIVE_MS = 1000;
const STALL_MS = 2500;

// Watches for a page that stops answering taps: a sign of life every second (a gap means the page's code was
// stuck), stretches of code that ran over a second, and what each tap landed on (an invisible layer catching
// taps would show up here).
const startFreezeWatch = () => {
    let last = Date.now();
    setInterval(() => {
        const now = Date.now();
        if (now - last > STALL_MS) debugLog('freeze', `page did not respond for ${((now - last) / 1000).toFixed(1)}s`);
        last = now;
        saveBox();
        watcher?.postMessage(now);
    }, ALIVE_MS);
    try {
        new PerformanceObserver(list => {
            list.getEntries().forEach(entry => {
                if (entry.duration >= 1000)
                    debugLog('freeze', `code ran ${Math.round(entry.duration)} ms without a break`);
            });
        }).observe({ type: 'longtask', buffered: true });
    } catch {
        /* long tasks not reported by this browser */
    }
    document.addEventListener(
        'pointerdown',
        event =>
            debugLog('tap', `${describe(event.target)} at ${Math.round(event.clientX)},${Math.round(event.clientY)}`),
        { capture: true, passive: true }
    );
    window.addEventListener('pagehide', saveBox);
    document.addEventListener('visibilitychange', saveBox);
};

// The watcher: a small background thread (a web worker) that the page tells "still running" every second, and that
// writes down when it last heard from the page and when it last ran itself. It runs apart from the page's code, so
// after a freeze it tells two very different cases apart:
// - the watcher went on running after the page fell silent: the page's own code got stuck (a script that never
//   finished, e.g. an endless loop), and the time it fell silent is when;
// - both stopped together: Chrome stopped the whole tab (or it was closed), and no script of the page is to blame.
// Kept in the browser's database (IndexedDB), which the watcher can write and the log page (/log.html) can read.
export const WATCH_DB = 'debug_watch';
const WATCH_STORE = 'state';
const WATCH_KEY = 'watch';
export type TWatch = { page_at: number; watcher_at: number };

const WATCHER_CODE = `
var db = null, page_at = 0;
var open = indexedDB.open('${WATCH_DB}', 1);
open.onupgradeneeded = function () { open.result.createObjectStore('${WATCH_STORE}'); };
open.onsuccess = function () { db = open.result; };
onmessage = function (event) { page_at = event.data; };
setInterval(function () {
    if (!db || !page_at) return;
    try {
        db.transaction('${WATCH_STORE}', 'readwrite').objectStore('${WATCH_STORE}')
            .put({ page_at: page_at, watcher_at: Date.now() }, '${WATCH_KEY}');
    } catch (e) {}
}, 1000);
`;

let watcher: Worker | null = null;

/** What the watcher wrote down during the previous load of the page, if anything. */
export const readWatch = (): Promise<TWatch | null> =>
    new Promise(resolve => {
        try {
            const open = indexedDB.open(WATCH_DB, 1);
            open.onupgradeneeded = () => open.result.createObjectStore(WATCH_STORE);
            open.onerror = () => resolve(null);
            open.onsuccess = () => {
                const db = open.result;
                try {
                    const get = db.transaction(WATCH_STORE, 'readonly').objectStore(WATCH_STORE).get(WATCH_KEY);
                    get.onsuccess = () => resolve((get.result as TWatch) ?? null);
                    get.onerror = () => resolve(null);
                } catch {
                    resolve(null);
                } finally {
                    db.close();
                }
            };
        } catch {
            resolve(null);
        }
    });

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8);

/** A watcher gap this long means the page's code was stuck while the watcher still ran. */
export const STUCK_GAP_MS = 5000;

/** The watcher's record in words, for the log. */
export const describeWatch = (watch: TWatch | null): string => {
    if (!watch?.page_at || !watch.watcher_at) return 'unknown (no watcher record)';
    const gap = watch.watcher_at - watch.page_at;
    if (gap > STUCK_GAP_MS)
        return (
            `the page's code got stuck at ${clock(watch.page_at)}; its watcher kept running until ` +
            `${clock(watch.watcher_at)} (${Math.round(gap / 1000)}s later)`
        );
    return `the page and its watcher both stopped at ${clock(watch.watcher_at)} (the tab was closed, or Chrome stopped the whole tab)`;
};

const TRAIL_REPORTED_KEY = 'debug_trail_reported';

// Work from the previous load that never finished goes into the log once, so it stays after the trail is replaced.
const reportStuckTrail = () => {
    try {
        const trail = readTrail();
        if (!trail || window.localStorage.getItem(TRAIL_REPORTED_KEY) === String(trail.saved_at)) return;
        const stuck = trail.entries.filter(entry => entry.ms === undefined);
        if (!stuck.length) return;
        window.localStorage.setItem(TRAIL_REPORTED_KEY, String(trail.saved_at));
        debugLog('trail', `before this load, this never finished: ${stuck.map(describeEntry).join(' || ')}`);
        const before = trail.entries.filter(entry => entry.ms !== undefined).slice(-6);
        if (before.length) debugLog('trail', `ran just before it: ${before.map(describeEntry).join(' || ')}`);
    } catch {
        /* storage blocked */
    }
};

const startWatcher = () => {
    try {
        const url = URL.createObjectURL(new Blob([WATCHER_CODE], { type: 'text/javascript' }));
        watcher = new Worker(url);
        watcher.postMessage(Date.now());
    } catch {
        watcher = null; // no workers here: the log still has the page's own last sign of life
    }
};

// Sockets to other services than Deriv's (Hotjar, LiveChat, the chat's Firebase…) opening and closing: their own
// reconnecting is otherwise invisible. Deriv's sockets are already logged by the code that owns them.
const watchOutsideSockets = () => {
    const Native = window.WebSocket;
    if (typeof Native !== 'function') return;
    class LoggedWebSocket extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            try {
                const host = new URL(String(url)).host;
                if (/deriv/.test(host)) return;
                debugLog('socket', `${host}: opening`);
                this.addEventListener('open', () => debugLog('socket', `${host}: open`));
                this.addEventListener('close', event => debugLog('socket', `${host}: closed (${event.code})`));
            } catch {
                /* an address URL cannot read: nothing to log */
            }
        }
    }
    window.WebSocket = LoggedWebSocket;
};

// What the service worker did before this page loaded (e.g. the page load it gave up on).
const showServiceWorkerHistory = () => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker || typeof MessageChannel !== 'function') return;
    const channel = new MessageChannel();
    channel.port1.onmessage = event => {
        const lines: string[] = event.data?.data ?? [];
        if (lines.length) debugLog('sw', `earlier:\n${lines.join('\n')}`);
    };
    worker.postMessage({ type: 'GET_SW_LOG' }, [channel.port2]);
};

const APP_VERSION = process.env.APP_VERSION || 'unknown';
// What the watcher wrote down during the previous load, read before this load's watcher starts writing.
let watch_before = 'unknown';
const WATCH_READ_TIMEOUT_MS = 1500;

const swState = () => {
    if (!('serviceWorker' in navigator)) return 'not supported';
    if (navigator.serviceWorker.controller) return 'on (controls this page)';
    return 'off for this page';
};

/** What the page was running at its last drop (see debug-trail.ts), for the copied log. */
export const trailLines = (trail: TTrail | null): string[] => {
    if (!trail?.entries.length) return [];
    const stuck = trail.entries.filter(entry => entry.ms === undefined).length;
    return [
        `What the page ran at its last drop (saved ${clock(trail.saved_at)}; ${
            stuck ? `${stuck} NOT FINISHED: that is where it got stuck` : 'everything finished'
        }):`,
        ...trail.entries.map(entry => `  ${describeEntry(entry)}`),
        '',
    ];
};

/** The whole black box as text, for pasting into a bug report. */
export const blackBoxText = (saved_alive_at: string) =>
    [
        `Debug log copied ${new Date().toString()}`,
        `App version: ${APP_VERSION}`,
        `Service worker: ${swState()}`,
        `Outside scripts: ${areOutsideScriptsOff() ? 'OFF (test without them)' : 'on'}`,
        `Chat connection: ${isChatTestOff() ? 'OFF (test without it)' : 'on'}`,
        `Freeze fix: ${isFixTestOff() ? 'OFF (test without it)' : 'on'}`,
        `Page: ${window.location.pathname}${window.location.hash}`,
        `Browser: ${navigator.userAgent}`,
        `Online now: ${navigator.onLine}`,
        `Last sign of life before this load: ${saved_alive_at || 'unknown'}`,
        `Watcher before this load: ${watch_before}`,
        '',
        ...trailLines(readTrail()),
        ...box,
    ].join('\n');

const copyText = async (text: string) => {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Older browsers, or the clipboard refused: copy from a hidden text box instead.
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch {
            ok = false;
        }
        area.remove();
        return ok;
    }
};

// A "Copy log" button, so the black box (including what happened before a freeze) can be pasted into a message
// in one go instead of read off the console screen by screen.
const addCopyButton = (saved_alive_at: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Copy log';
    button.setAttribute('data-debug-copy-log', '');
    button.style.cssText =
        'position:fixed;left:8px;bottom:96px;z-index:2147483647;padding:8px 12px;border:none;border-radius:16px;' +
        'background:#151b26;color:#fff;font:600 13px sans-serif;opacity:0.85;';
    button.addEventListener('click', async () => {
        const ok = await copyText(blackBoxText(saved_alive_at));
        button.textContent = ok ? `Copied ${box.length} lines` : 'Copy failed: see console';
        if (!ok) console.warn(blackBoxText(saved_alive_at)); // eslint-disable-line no-console
        setTimeout(() => (button.textContent = 'Copy log'), 3000);
    });
    document.body.appendChild(button);
};

/** Opens the on-phone console in debug mode. Call before the rest of the app starts. */
export const startDebugConsole = async () => {
    if (!isDebugMode()) return;
    // Before any other script makes its sockets.
    watchOutsideSockets();
    try {
        const { default: eruda } = await import('eruda');
        eruda.init();
        const saved = readBlackBox();
        if (saved.lines.length) {
            // eslint-disable-next-line no-console
            console.warn(
                `Saved log from before this page loaded (last sign of life ${saved.alive_at || 'unknown'}):\n` +
                    saved.lines.join('\n')
            );
        }
        box = [...saved.lines, `${time()} ---- page loaded ----`, ...box].slice(-BOX_SIZE);
        box_dirty = true;
        box_ready = true;
        const previous = await Promise.race([
            readWatch(),
            new Promise<null>(resolve => setTimeout(() => resolve(null), WATCH_READ_TIMEOUT_MS)),
        ]);
        watch_before = describeWatch(previous);
        startWatcher();
        const lines = early ?? [];
        early = null;
        lines.forEach(line => console.info(line)); // eslint-disable-line no-console
        startFreezeWatch();
        addCopyButton(saved.alive_at);
        debugLog(
            'debug',
            `console on; app ${APP_VERSION}; service worker ${swState()}; outside scripts ${areOutsideScriptsOff() ? 'OFF (test)' : 'on'}; chat ${isChatTestOff() ? 'OFF (test)' : 'on'}; freeze fix ${isFixTestOff() ? 'OFF (test)' : 'on'}; ${navigator.onLine ? 'online' : 'offline'}; ${navigator.userAgent}`
        );
        if (previous) debugLog('debug', `before this load, ${watch_before}`);
        reportStuckTrail();
        // Requests the background script (service worker) gave up on, which its own console would hide.
        navigator.serviceWorker?.addEventListener('message', event => {
            if (event.data?.type === 'SW_LOG') debugLog('sw', String(event.data.message));
        });
        showServiceWorkerHistory();
        window.addEventListener('online', () => debugLog('browser', 'online event'));
        window.addEventListener('offline', () => debugLog('browser', 'offline event'));
        document.addEventListener('visibilitychange', () => {
            debugLog('browser', `page ${document.visibilityState}`);
            saveBox();
        });
        // Chrome pauses a background page ("freeze") and is meant to wake it ("resume") when it is shown again:
        // a page that froze and never woke cannot log anything, so the last line saved says so.
        document.addEventListener('freeze', () => {
            debugLog('browser', 'Chrome paused the page (freeze)');
            saveBox();
        });
        document.addEventListener('resume', () => debugLog('browser', 'Chrome woke the page (resume)'));
        window.addEventListener('pageshow', event => {
            if (event.persisted) debugLog('browser', 'page restored from the back/forward cache');
        });
        window.addEventListener('pagehide', event => {
            debugLog('browser', `page hide${event.persisted ? ' (kept in the back/forward cache)' : ''}`);
            saveBox();
        });
        // Chrome only: the phone switched networks (e.g. Wi-Fi to mobile data), even when no offline event fires.
        const connection = (
            navigator as Navigator & { connection?: EventTarget & { type?: string; effectiveType?: string } }
        ).connection;
        connection?.addEventListener('change', () =>
            debugLog('browser', `network changed: ${connection.type ?? '?'} ${connection.effectiveType ?? ''}`.trim())
        );
    } catch (error) {
        early = null;
        console.error('Debug console failed to load', error); // eslint-disable-line no-console
    }
};
