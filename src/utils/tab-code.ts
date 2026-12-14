// Every tab's code loaded up front, the way DTrader works: once the app has started it fetches the code of all
// tabs in the background, so a tab opened later (even with the Wi-Fi off) needs nothing from the network. A tab
// whose code could not be fetched yet keeps waiting while the connection is down and loads by itself once it is
// back, instead of failing for good (React.lazy keeps a failed load forever).

import { isChunkLoadError } from './chunk-reload';
import { debugLog } from './debug-console';
import { checkConnection } from './network-recovery';

export const RETRY_MS = 3000;
/** Give up after about ten minutes; the error page and the network watchdog take over from there. */
export const MAX_TRIES = 200;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Waits until the site answers again. */
export const waitForConnection = async (retry_ms = RETRY_MS) => {
    // eslint-disable-next-line no-await-in-loop
    while (!(await checkConnection())) await sleep(retry_ms);
};

/** `load`, retried after the connection is back whenever its code chunk fails to load. */
export const loadWithRetry =
    <T>(load: () => Promise<T>, wait: () => Promise<void> = waitForConnection, max_tries = MAX_TRIES) =>
    async (): Promise<T> => {
        for (let attempt = 1; ; attempt++) {
            try {
                // eslint-disable-next-line no-await-in-loop
                return await load();
            } catch (error) {
                if (attempt >= max_tries || !isChunkLoadError(error)) throw error;
                debugLog('tabs', `tab code failed to load (try ${attempt}): waiting for the connection`);
                // eslint-disable-next-line no-await-in-loop
                await wait();
            }
        }
    };

/** Fetches every tab's code in the background, a little after start-up so it doesn't slow the first screen. */
export const preloadTabCode = (loaders: (() => Promise<unknown>)[], delay_ms = 2500) => {
    const timer = setTimeout(() => {
        loaders.forEach(load => {
            load().catch(() => undefined); // retried when the tab is opened
        });
    }, delay_ms);
    return () => clearTimeout(timer);
};
