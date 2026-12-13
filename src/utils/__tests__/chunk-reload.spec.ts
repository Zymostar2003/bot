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
