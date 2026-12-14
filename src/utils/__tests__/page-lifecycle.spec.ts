import { PAGE_WAKE_EVENT, SLEEP_GAP_MS, startPageLifecycle, TPageWake } from '../page-lifecycle';

jest.mock('../connection-log', () => ({ connectionLog: jest.fn() }));

describe('startPageLifecycle', () => {
    let stop: () => void;
    let wakes: TPageWake[];
    const onWake = (event: Event) => wakes.push((event as CustomEvent<TPageWake>).detail);

    const setVisibility = (state: DocumentVisibilityState) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
    };

    beforeEach(() => {
        jest.useFakeTimers();
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
        wakes = [];
        window.addEventListener(PAGE_WAKE_EVENT, onWake);
        stop = startPageLifecycle();
    });

    afterEach(() => {
        stop();
        window.removeEventListener(PAGE_WAKE_EVENT, onWake);
        jest.useRealTimers();
    });

    it('wakes the connections when Chrome resumes a paused page', () => {
        document.dispatchEvent(new Event('freeze'));
        jest.advanceTimersByTime(5000);
        document.dispatchEvent(new Event('resume'));
        jest.advanceTimersByTime(300);
        expect(wakes).toHaveLength(1);
        expect(wakes[0].reason).toBe('resumed after a pause');
        expect(wakes[0].away_ms).toBeGreaterThanOrEqual(5000);
    });

    it('wakes them on a restore from the back/forward cache, but not on an ordinary load', () => {
        const show = (persisted: boolean) => {
            const event = new Event('pageshow') as PageTransitionEvent;
            Object.defineProperty(event, 'persisted', { value: persisted });
            window.dispatchEvent(event);
        };
        show(false);
        jest.advanceTimersByTime(300);
        expect(wakes).toHaveLength(0);
        show(true);
        jest.advanceTimersByTime(300);
        expect(wakes.map(w => w.reason)).toEqual(['restored from the back/forward cache']);
    });

    it('sends one wake for signs that come together', () => {
        setVisibility('hidden');
        jest.advanceTimersByTime(3000);
        setVisibility('visible');
        window.dispatchEvent(new Event('online'));
        jest.advanceTimersByTime(300);
        expect(wakes).toHaveLength(1);
        expect(wakes[0].reason).toBe('shown again, online');
        expect(wakes[0].away_ms).toBeGreaterThanOrEqual(3000);
    });

    it('does not wake anything when the page is only hidden', () => {
        setVisibility('hidden');
        jest.advanceTimersByTime(300);
        expect(wakes).toHaveLength(0);
    });

    it('wakes them when the timers were paused without any event', () => {
        const now = Date.now();
        const spy = jest.spyOn(Date, 'now').mockReturnValue(now + SLEEP_GAP_MS + 5000);
        jest.advanceTimersByTime(2000);
        spy.mockRestore();
        jest.advanceTimersByTime(300);
        expect(wakes.map(w => w.reason)).toEqual(['timers were paused']);
    });
});
