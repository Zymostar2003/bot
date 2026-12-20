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

describe('SequentialAnalyst record: Rise/Fall entries settle like an N-tick contract', () => {
    const FALL = { contract: 'PUT', barrier: null, family: 'risefall', label: 'FALL', fair: 0.5, confidence: 80, z: 2 };
    const RISE = { ...FALL, contract: 'CALL', label: 'RISE' };

    // Feeds ticks one at a time (digits under 1000, so the analyst stays warming and only scores).
    const feed = (ticks = 3) => {
        const a = new SequentialAnalyst('R_10', ['risefall'], STEP, { riseFallTicks: () => ticks });
        const prices: number[] = [];
        const times: number[] = [];
        const push = (price: number) => {
            prices.push(price);
            times.push(1000 + 2 * prices.length);
            a.onTick(
                prices.map(() => 0),
                [...prices],
                [...times]
            );
        };
        // T0 is the newest tick when the entry opens.
        const enter = (signal: typeof FALL, t0: number) => {
            push(t0);
            (a as unknown as { openEntry: (s: typeof FALL) => void }).openEntry(signal);
        };
        return { a, push, enter };
    };

    it.each([
        [FALL, 99.5, { wins: 1, losses: 0 }],
        [FALL, 100.2, { wins: 0, losses: 1 }],
        [FALL, 100.0, { wins: 0, losses: 1 }],
        [RISE, 100.2, { wins: 1, losses: 0 }],
        [RISE, 99.5, { wins: 0, losses: 1 }],
        [RISE, 100.0, { wins: 0, losses: 1 }],
    ])('N=3 %p with T3=%p', (signal, t3, record) => {
        const { a, push, enter } = feed(3);
        enter(signal, 100.0);
        push(99.8);
        push(100.1);
        expect(a.get().record).toEqual({ wins: 0, losses: 0 }); // still waiting for T3
        push(t3);
        expect(a.get().record).toEqual(record);
        push(90);
        expect(a.get().record).toEqual(record); // scored once
    });

    it('scores N=1 on the next tick against the entry', () => {
        const { a, push, enter } = feed(1);
        enter(FALL, 100.0);
        push(99.9);
        expect(a.get().record).toEqual({ wins: 1, losses: 0 });
    });

    it('does not count a repeated tick as one of the N', () => {
        const a = new SequentialAnalyst('R_10', ['risefall'], STEP, { riseFallTicks: () => 2 });
        a.onTick([0], [100], [1000]);
        (a as unknown as { openEntry: (s: typeof FALL) => void }).openEntry(FALL);
        a.onTick([0, 0], [100, 99], [1000, 1002]);
        a.onTick([0, 0], [100, 99], [1000, 1002]); // the same tick again
        expect(a.get().record).toEqual({ wins: 0, losses: 0 });
        a.onTick([0, 0, 0], [100, 99, 101], [1000, 1002, 1004]);
        expect(a.get().record).toEqual({ wins: 0, losses: 1 });
    });

    it('drops an entry whose tick left the buffer instead of guessing', () => {
        const a = new SequentialAnalyst('R_10', ['risefall'], STEP, { riseFallTicks: () => 2 });
        a.onTick([0], [100], [1000]);
        (a as unknown as { openEntry: (s: typeof FALL) => void }).openEntry(FALL);
        // A reload after a reconnect brings a buffer without the entry tick.
        a.onTick([0, 0, 0], [98, 97, 96], [1010, 1012, 1014]);
        a.onTick([0, 0, 0, 0], [98, 97, 96, 95], [1010, 1012, 1014, 1016]);
        expect(a.get().record).toEqual({ wins: 0, losses: 0 });
    });

    it('counts real ticks after the entry across a reloaded buffer', () => {
        const a = new SequentialAnalyst('R_10', ['risefall'], STEP, { riseFallTicks: () => 3 });
        a.onTick([0, 0], [100.3, 100], [998, 1000]);
        (a as unknown as { openEntry: (s: typeof FALL) => void }).openEntry(FALL);
        // Offline for two ticks, then the history comes back with them and the third.
        a.onTick([0, 0, 0, 0], [100, 99.8, 100.1, 99.5], [1000, 1002, 1004, 1006]);
        expect(a.get().record).toEqual({ wins: 1, losses: 0 });
    });

    it('keeps scoring digit entries on the next tick’s digit', () => {
        const a = new SequentialAnalyst('R_10', ['evenodd'], STEP, { riseFallTicks: () => 5 });
        a.onTick([1], [100.01], [1000]);
        (a as unknown as { openEntry: (s: unknown) => void }).openEntry({
            ...FALL,
            contract: 'DIGITEVEN',
            family: 'evenodd',
            label: 'EVEN',
        });
        a.onTick([1, 4], [100.01, 100.04], [1000, 1002]);
        expect(a.get().record).toEqual({ wins: 1, losses: 0 });
    });
});
