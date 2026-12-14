import { loadWithRetry, preloadTabCode } from '../tab-code';

const chunkError = () => Object.assign(new Error('Loading chunk 42 failed.'), { name: 'ChunkLoadError' });

describe('tab code', () => {
    it('waits for the connection and loads again when a code chunk failed (Wi-Fi off)', async () => {
        const load = jest
            .fn()
            .mockRejectedValueOnce(chunkError())
            .mockRejectedValueOnce(chunkError())
            .mockResolvedValue('tab');
        const wait = jest.fn(() => Promise.resolve());
        await expect(loadWithRetry(load, wait)()).resolves.toBe('tab');
        expect(load).toHaveBeenCalledTimes(3);
        expect(wait).toHaveBeenCalledTimes(2);
    });

    it('passes other errors on at once, and gives up after the last try', async () => {
        const wait = jest.fn(() => Promise.resolve());
        await expect(loadWithRetry(() => Promise.reject(new Error('bug')), wait)()).rejects.toThrow('bug');
        expect(wait).not.toHaveBeenCalled();
        await expect(loadWithRetry(() => Promise.reject(chunkError()), wait, 3)()).rejects.toThrow('Loading chunk');
        expect(wait).toHaveBeenCalledTimes(2);
    });

    it('fetches every tab in the background after start-up, ignoring failures', async () => {
        jest.useFakeTimers();
        const loaders = [jest.fn(() => Promise.resolve()), jest.fn(() => Promise.reject(chunkError()))];
        preloadTabCode(loaders, 2500);
        expect(loaders[0]).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2500);
        loaders.forEach(load => expect(load).toHaveBeenCalledTimes(1));
        const cancel = preloadTabCode(loaders, 2500);
        cancel();
        await jest.advanceTimersByTimeAsync(5000);
        expect(loaders[0]).toHaveBeenCalledTimes(1);
        jest.useRealTimers();
    });
});
