import { isChunkLoadError, reloadForNewVersion } from '../chunk-reload';

describe('chunk reload', () => {
    it('recognises chunk load failures', () => {
        expect(
            isChunkLoadError(
                new Error(
                    'Loading CSS chunk 3643 failed.\n(https://www.profits.co.ke/static/css/async/3643.1bfb4297.css)'
                )
            )
        ).toBe(true);
        expect(isChunkLoadError(Object.assign(new Error('x'), { name: 'ChunkLoadError' }))).toBe(true);
        expect(isChunkLoadError(new Error('Loading chunk 5675 failed.'))).toBe(true);
        expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
        expect(isChunkLoadError(undefined)).toBe(false);
    });

    it('reloads once a minute at most', () => {
        const reload = jest.fn();
        Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
        window.sessionStorage.clear();
        expect(reloadForNewVersion(1_000_000)).toBe(true);
        expect(reloadForNewVersion(1_030_000)).toBe(false);
        expect(reloadForNewVersion(1_061_000)).toBe(true);
        expect(reload).toHaveBeenCalledTimes(2);
    });
});

describe('chunk failure without a connection', () => {
    const original_fetch = global.fetch;
    afterEach(() => {
        global.fetch = original_fetch;
        jest.resetModules();
    });

    it('waits for the connection instead of reloading into another failure', async () => {
        jest.resetModules();
        const recovery = await import('../network-recovery');
        const report = jest.spyOn(recovery, 'reportConnectionProblem').mockReturnValue(true);
        const { handleChunkFailure } = await import('../chunk-reload');
        const reload = jest.fn();
        Object.defineProperty(window, 'location', { value: { ...window.location, reload }, writable: true });
        window.sessionStorage.clear();

        global.fetch = jest.fn(() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
        await expect(handleChunkFailure()).resolves.toBe('offline');
        expect(report).toHaveBeenCalledWith(true);
        expect(reload).not.toHaveBeenCalled();
        // The one reload a minute is still unused for when the connection is back.
        expect(window.sessionStorage.getItem('chunk_reload_at')).toBeNull();

        global.fetch = jest.fn(() => Promise.resolve({ ok: true } as Response)) as unknown as typeof fetch;
        await expect(handleChunkFailure()).resolves.toBe('reloading');
        expect(reload).toHaveBeenCalledTimes(1);
        await expect(handleChunkFailure()).resolves.toBe('failed');
    });
});
