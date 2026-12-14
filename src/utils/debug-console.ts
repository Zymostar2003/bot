// On-phone console for diagnosing problems (phones have no F12). Opening the site with ?debug=1 turns it on for that
// tab, including the refreshes the app does by itself after a drop; ?debug=0 turns it off. The console code is
// only downloaded when it is turned on.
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
    if (early) early.push(line);
    else console.info(line); // eslint-disable-line no-console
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

const swState = () => {
    if (!('serviceWorker' in navigator)) return 'not supported';
    if (navigator.serviceWorker.controller) return 'on (controls this page)';
    return 'off for this page';
};

/** The whole black box as text, for pasting into a bug report. */
export const blackBoxText = (saved_alive_at: string) =>
    [
        `Debug log copied ${new Date().toString()}`,
        `App version: ${APP_VERSION}`,
        `Service worker: ${swState()}`,
        `Page: ${window.location.pathname}${window.location.hash}`,
        `Browser: ${navigator.userAgent}`,
        `Online now: ${navigator.onLine}`,
        `Last sign of life before this load: ${saved_alive_at || 'unknown'}`,
        '',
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
        const lines = early ?? [];
        early = null;
        lines.forEach(line => console.info(line)); // eslint-disable-line no-console
        startFreezeWatch();
        addCopyButton(saved.alive_at);
        debugLog(
            'debug',
            `console on; app ${APP_VERSION}; service worker ${swState()}; ${navigator.onLine ? 'online' : 'offline'}; ${navigator.userAgent}`
        );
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
