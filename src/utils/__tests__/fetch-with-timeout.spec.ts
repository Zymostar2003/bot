import { FetchTimeoutError,fetchWithTimeout } from '../fetch-with-timeout';

describe('fetchWithTimeout', () => {
    const original = global.fetch;
    afterEach(() => {
        global.fetch = original;
        jest.useRealTimers();
    });

    // A request on a dead connection: never answers, fails only when aborted.
    const hangingFetch = () =>
        jest.fn(
            (_url: string, init: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
                })
        );

    it('gives up on a request that hangs, so the caller can retry', async () => {
        jest.useFakeTimers();
        global.fetch = hangingFetch() as unknown as typeof fetch;
        const result = fetchWithTimeout('https://example.test/otp', {}, 5000);
        jest.advanceTimersByTime(5000);
        await expect(result).rejects.toBeInstanceOf(FetchTimeoutError);
    });

    it('returns answers and passes other errors on', async () => {
        global.fetch = jest.fn(() => Promise.resolve({ ok: true } as Response)) as unknown as typeof fetch;
        await expect(fetchWithTimeout('https://example.test/a')).resolves.toEqual({ ok: true });
        global.fetch = jest.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
        await expect(fetchWithTimeout('https://example.test/a')).rejects.toThrow('Failed to fetch');
    });

    it("keeps the caller's own abort working", async () => {
        global.fetch = hangingFetch() as unknown as typeof fetch;
        const controller = new AbortController();
        const result = fetchWithTimeout('https://example.test/a', { signal: controller.signal });
        controller.abort();
        await expect(result).rejects.toThrow('Aborted');
    });
});
