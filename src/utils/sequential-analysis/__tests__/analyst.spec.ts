import { ANALYST_STEPS, READY_TICKS, SequentialAnalyst } from '../analyst';

const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// A strong, building Even edge.
const evenBuilding = (n: number) => {
    const r = rng(11);
    return Array.from({ length: n }, (_, i) => {
        const even = r() < 0.52 + 0.14 * (i / n) ** 3;
        const d = Math.floor(r() * 5) * 2;
        return even ? d : d + 1;
    });
};

const STEP = 10;
const finishPass = () => jest.advanceTimersByTime(STEP * ANALYST_STEPS.length + 1);

describe('SequentialAnalyst', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('collects 1000 ticks before analysing', () => {
        const a = new SequentialAnalyst('R_10', ['evenodd'], STEP);
        a.onTick(evenBuilding(400));
        expect(a.get().phase).toBe('warming');
        expect(a.get().samples).toBe(400);
    });

    it('reveals the steps of a pass one by one', () => {
        const a = new SequentialAnalyst('R_10', ['evenodd'], STEP);
        a.onTick(evenBuilding(1200));
        expect(a.get().phase).toBe('analysing');
        expect(a.get().cycle).toBe(1);
        expect(a.get().step).toBe(0);
        jest.advanceTimersByTime(STEP);
        expect(a.get().step).toBe(1);
        finishPass();
        expect(a.get().step).toBe(ANALYST_STEPS.length);
    });

    it('validates on two passes, waits for the double pullback, then opens and closes the entry window', () => {
        const a = new SequentialAnalyst('R_10', ['evenodd'], STEP);
        const digits = evenBuilding(1200);
        a.onTick(digits);
        finishPass();
        expect(a.get().validating).toEqual({ label: 'EVEN', passes: 1 });
        digits.push(2);
        a.onTick([...digits]);
        finishPass();
        expect(a.get().phase).toBe('pullback');
        expect(a.get().signal?.label).toBe('EVEN');

        // Pullback 1 needs 3 odd digits in a row: an even one after two starts the count again.
        [1, 3, 4, 1, 3].forEach(d => {
            digits.push(d);
            a.onTick([...digits]);
        });
        expect(a.get().pullback.against).toBe(2);
        expect(a.get().phase).toBe('pullback');
        // The third odd completes pullback 1; then 2 evens confirm and 2 odds make pullback 2.
        digits.push(5);
        a.onTick([...digits]);
        expect(a.get().pullback.stage).toBe('confirm');
        [2, 4, 7].forEach(d => {
            digits.push(d);
            a.onTick([...digits]);
        });
        expect(a.get().pullback.stage).toBe('second');
        expect(a.get().phase).toBe('pullback');
        digits.push(9);
        a.onTick([...digits]);
        expect(a.get().phase).toBe('ready');
        expect(a.get().ready_left).toBe(READY_TICKS);

        // The next tick scores the entry; the window then runs out.
        for (let i = 0; i < READY_TICKS; i++) {
            digits.push(6);
            a.onTick([...digits]);
        }
        expect(a.get().record).toEqual({ wins: 1, losses: 0 });
        expect(a.get().phase).toBe('analysing');
        expect(a.get().last_end).toBe('expired');
    });

    it('opens the entry window at once for Differs, which needs no pullback', () => {
        const r = rng(5);
        const n = 1200;
        // 7 grows rare: a Differs 7 edge.
        const digits = Array.from({ length: n }, (_, i) => {
            const d = Math.floor(r() * 10);
            return d === 7 && r() > 0.3 * (1 - i / n) ? Math.floor(r() * 7) : d;
        });
        const a = new SequentialAnalyst('R_10', ['matchesdiffers'], STEP);
        a.onTick(digits);
        finishPass();
        digits.push(1);
        a.onTick([...digits]);
        finishPass();
        expect(a.get().signal?.label).toBe('DIFFERS 7');
        expect(a.get().phase).toBe('ready');
        expect(a.get().ready_left).toBe(READY_TICKS);
    });

    it('starts over on another asset', () => {
        const a = new SequentialAnalyst('R_10', ['evenodd'], STEP);
        a.onTick(evenBuilding(1200));
        a.reset('R_25');
        expect(a.get()).toMatchObject({ symbol: 'R_25', phase: 'warming', cycle: 0, signal: null });
    });
});
