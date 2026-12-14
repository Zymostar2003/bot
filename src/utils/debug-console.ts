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
        debugLog('debug', `console on; ${navigator.onLine ? 'online' : 'offline'}; ${navigator.userAgent}`);
        // Requests the background script (service worker) gave up on, which its own console would hide.
        navigator.serviceWorker?.addEventListener('message', event => {
            if (event.data?.type === 'SW_LOG') debugLog('sw', String(event.data.message));
        });
        showServiceWorkerHistory();
        window.addEventListener('online', () => debugLog('browser', 'online event'));
        window.addEventListener('offline', () => debugLog('browser', 'offline event'));
        document.addEventListener('visibilitychange', () => debugLog('browser', `page ${document.visibilityState}`));
    } catch (error) {
        early = null;
        console.error('Debug console failed to load', error); // eslint-disable-line no-console
    }
};
