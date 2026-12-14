// After the Wi-Fi drops or switches to mobile data, a request sent over the dead connection can hang for minutes
// instead of failing, and whatever awaits it (reconnecting the trading account, loading settings) waits with it.
// Every request the app depends on gets a deadline instead: past it, the request is aborted and fails like any
// other network error, so the usual retry runs.

export const DEFAULT_TIMEOUT_MS = 15000;

export class FetchTimeoutError extends Error {
    constructor(url: string, timeout_ms: number) {
        super(`No answer from ${url} within ${Math.round(timeout_ms / 1000)}s`);
        this.name = 'FetchTimeoutError';
    }
}

export const fetchWithTimeout = (
    input: string,
    init: RequestInit = {},
    timeout_ms = DEFAULT_TIMEOUT_MS
): Promise<Response> => {
    const controller = new AbortController();
    // Keep an abort the caller asked for working too.
    init.signal?.addEventListener('abort', () => controller.abort());
    let timed_out = false;
    const timer = setTimeout(() => {
        timed_out = true;
        controller.abort();
    }, timeout_ms);
    return fetch(input, { ...init, signal: controller.signal })
        .catch(error => {
            throw timed_out ? new FetchTimeoutError(input, timeout_ms) : error;
        })
        .finally(() => clearTimeout(timer));
};
