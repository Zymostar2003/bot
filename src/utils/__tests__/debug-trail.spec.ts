// The trail patches browser globals, so each test loads it fresh in its own module registry.
import type * as Trail from '../debug-trail';

const nativeAdd = EventTarget.prototype.addEventListener;
const nativeRemove = EventTarget.prototype.removeEventListener;
const windowAdd = window.addEventListener;
const windowRemove = window.removeEventListener;
const nativeTimeout = window.setTimeout;
const nativeMicrotask = window.queueMicrotask;

const load = (): typeof Trail => {
    let mod: typeof Trail | undefined;
    jest.isolateModules(() => {
        mod = require('../debug-trail'); // eslint-disable-line @typescript-eslint/no-var-requires
    });
    return mod as typeof Trail;
};

describe('debug trail', () => {
    afterEach(() => {
        EventTarget.prototype.addEventListener = nativeAdd;
        EventTarget.prototype.removeEventListener = nativeRemove;
        window.addEventListener = windowAdd;
        window.removeEventListener = windowRemove;
        window.setTimeout = nativeTimeout;
        window.queueMicrotask = nativeMicrotask;
        window.sessionStorage.clear();
        window.localStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('changes nothing outside debug mode', () => {
        load();
        expect(EventTarget.prototype.addEventListener).toBe(nativeAdd);
        expect(window.setTimeout).toBe(nativeTimeout);
    });

    it('writes down what runs after going offline, and leaves unfinished work marked NOT FINISHED', () => {
        window.history.replaceState(null, '', '/?debug=1');
        const { readTrail, describeEntry, runTraced } = load();
        const seen: string[] = [];
        function onOffline() {
            seen.push('offline');
        }
        window.addEventListener('offline', onOffline);
        window.dispatchEvent(new Event('offline'));
        expect(seen).toEqual(['offline']);

        let trail = readTrail();
        expect(trail?.entries).toHaveLength(1);
        expect(trail?.entries[0]).toMatchObject({ what: 'offline on window (onOffline)' });
        expect(trail?.entries[0].ms).toEqual(expect.any(Number));
        expect(trail?.entries[0].code).toContain('seen.push');

        // Work that throws (as a stand-in for work that never returns) is saved before it runs.
        expect(() =>
            runTraced(
                () => 'stuck work',
                () => {
                    expect(readTrail()?.entries.at(-1)?.ms).toBeUndefined();
                    throw new Error('stuck');
                },
                undefined,
                [],
                undefined
            )
        ).toThrow('stuck');
        trail = readTrail();
        expect(describeEntry(trail!.entries.at(-1)!)).toMatch(/stuck work: \d+ ms/);
        expect(describeEntry({ at: 0, what: 'timer (0 ms)', from: 'a.js:1:2', code: 'x' })).toMatch(
            /timer \(0 ms\): NOT FINISHED \| set up at a\.js:1:2 \| code: x$/
        );
        window.removeEventListener('offline', onOffline);
    });

    it('writes down ordinary work only in the seconds after a drop', () => {
        window.history.replaceState(null, '', '/?debug=1');
        const { readTrail } = load();
        const button = document.createElement('button');
        const onClick = jest.fn();
        button.addEventListener('click', onClick);
        button.click();
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(readTrail()).toBeNull();

        const onOffline = () => undefined;
        window.addEventListener('offline', onOffline);
        window.dispatchEvent(new Event('offline'));
        button.click();
        expect(readTrail()?.entries.map(entry => entry.what)).toEqual([
            'offline on window (onOffline)',
            'click on button (mockConstructor)',
        ]);
        window.removeEventListener('offline', onOffline);
    });

    it('writes the same work repeated in a row once, with a count', () => {
        window.history.replaceState(null, '', '/?debug=1');
        const { readTrail, describeEntry, runTraced } = load();
        const tick = () => undefined;
        runTraced(() => 'socket closed', tick, undefined, [], undefined, true);
        for (let i = 0; i < 5; i++) runTraced(() => 'animation frame', tick, undefined, [], undefined);
        const entries = readTrail()!.entries;
        expect(entries.map(entry => [entry.what, entry.n])).toEqual([
            ['socket closed', undefined],
            ['animation frame', 5],
        ]);
        expect(describeEntry(entries[1])).toMatch(/animation frame \(×5\): \d+ ms/);
    });

    it("names the app code under React's own steps", () => {
        const { stackPlaces } = load();
        const at = (place: string) => `    at ${place}`;
        const stack = [
            'Error',
            at('w.queueMicrotask (https://www.profits.co.ke/static/js/index.1.js:1:1)'),
            at('uw (https://www.profits.co.ke/static/js/lib-react.2.js:2:162362)'),
            at('uk (https://www.profits.co.ke/static/js/lib-react.2.js:2:161551)'),
            at('lH (https://www.profits.co.ke/static/js/lib-react.2.js:2:132601)'),
            at('onAnswer (https://www.profits.co.ke/static/js/index.1.js:68:4000)'),
            at('https://www.profits.co.ke/static/js/index.1.js:68:5000'),
        ].join('\n');
        expect(stackPlaces(stack)).toBe(
            'uw (static/js/lib-react.2.js:2:162362) < … < onAnswer (static/js/index.1.js:68:4000) < static/js/index.1.js:68:5000'
        );
        // Only React's own steps (e.g. its root listeners): the first three of them.
        expect(stackPlaces(stack.split('\n').slice(0, 5).join('\n'))).toBe(
            'uw (static/js/lib-react.2.js:2:162362) < uk (static/js/lib-react.2.js:2:161551) < lH (static/js/lib-react.2.js:2:132601)'
        );
        // App code first: as it is.
        expect(
            stackPlaces(['Error', at('set (x.js:1:1)'), at('a (index.js:1:2)'), at('b (lib-react.js:3:4)')].join('\n'))
        ).toBe('a (index.js:1:2) < b (lib-react.js:3:4)');
    });

    it('names the code that queued the work, not its own stand-in', async () => {
        window.history.replaceState(null, '', '/?debug=1');
        const { readTrail } = load();
        const onOffline = () => undefined;
        window.addEventListener('offline', onOffline);
        window.dispatchEvent(new Event('offline'));
        window.removeEventListener('offline', onOffline);

        const done = jest.fn();
        function setUpWork() {
            window.queueMicrotask(done);
        }
        setUpWork();
        await Promise.resolve();
        expect(done).toHaveBeenCalled();
        const entry = readTrail()!.entries.at(-1)!;
        expect(entry.what).toBe('queued work');
        expect(entry.from).toMatch(/^setUpWork \(/);
        expect(entry.from).not.toMatch(/queueMicrotask|deepError/);
    });

    it('still removes listeners and keeps timers working', () => {
        jest.useFakeTimers();
        window.history.replaceState(null, '', '/?debug=1');
        load();
        const onOnline = jest.fn();
        window.addEventListener('online', onOnline);
        window.removeEventListener('online', onOnline);
        window.dispatchEvent(new Event('online'));
        expect(onOnline).not.toHaveBeenCalled();

        const later = jest.fn();
        window.setTimeout(later, 100, 'a');
        jest.advanceTimersByTime(100);
        expect(later).toHaveBeenCalledWith('a');
        jest.useRealTimers();
    });
});
