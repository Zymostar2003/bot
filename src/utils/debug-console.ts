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

/** Writes a recovery step to the console, only in debug mode. */
export const debugLog = (area: string, message: string) => {
    if (!isDebugMode()) return;
    const line = `${time()} [${area}] ${message}`;
    if (early) early.push(line);
    else console.info(line); // eslint-disable-line no-console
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
        const lines = early ?? [];
        early = null;
        lines.forEach(line => console.info(line)); // eslint-disable-line no-console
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
