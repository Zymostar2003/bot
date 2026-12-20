import {
    againstRun,
    analyse,
    DIGIT_CANDIDATES,
    distribution,
    momentum,
    movesOf,
    PULLBACK_START,
    pullbackLength,
    pullbackPlan,
    pullbackProgress,
    pullbackStep,
    SEQ_WINDOWS,
    TPullback,
    winsDigit,
} from '../engine';

// Deterministic pseudo-random digits.
// mulberry32
const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const randomDigits = (n: number, seed = 7) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => Math.floor(r() * 10));
};
// Even digits get more frequent toward the most recent ticks.
const evenBuilding = (n: number) => {
    const r = rng(11);
    return Array.from({ length: n }, (_, i) => {
        const p_even = 0.52 + 0.14 * (i / n) ** 3;
        const even = r() < p_even;
        const d = Math.floor(r() * 5) * 2;
        return even ? d : d + 1;
    });
};

const EVEN = DIGIT_CANDIDATES.find(c => c.label === 'EVEN')!;
const OVER3 = DIGIT_CANDIDATES.find(c => c.label === 'OVER 3')!;

describe('sequential engine stages', () => {
    it('stage 1 measures the share in each rolling window, longest first', () => {
        const digits = [...Array(990).fill(1), ...Array(10).fill(2)];
        const shares = distribution(EVEN, digits);
        expect(shares).toHaveLength(SEQ_WINDOWS.length);
        expect(shares[0]).toBeCloseTo(1); // 10 of 1000
        expect(shares[5]).toBeCloseTo(40); // 10 of the last 25
    });

    it('stage 2 takes the shift from each window to the next shorter one', () => {
        expect(momentum([50, 52, 51, 55])).toEqual([2, -1, 4]);
    });

    it('wins follow Deriv’s digit rules', () => {
        expect(winsDigit(OVER3, 4)).toBe(true);
        expect(winsDigit(OVER3, 3)).toBe(false);
        expect(winsDigit({ contract: 'DIGITUNDER', barrier: 5 }, 4)).toBe(true);
        expect(winsDigit({ contract: 'DIGITDIFF', barrier: 7 }, 7)).toBe(false);
    });

    it('finds a strong, building Even edge and passes it', () => {
        const report = analyse({ digits: evenBuilding(1200) });
        const even = report.ranked.find(r => r.label === 'EVEN')!;
        expect(['accelerating', 'sustained']).toContain(even.pattern);
        expect(even.recent_edge).toBeGreaterThan(even.long_edge);
        expect(even.passes).toBe(true);
        expect(report.best?.label).toBe('EVEN');
    });

    it('rarely passes anything on random digits', () => {
        let passes = 0;
        for (let seed = 1; seed <= 100; seed++)
            if (analyse({ digits: randomDigits(1100, seed) }).best?.passes) passes++;
        expect(passes).toBeLessThanOrEqual(8);
    });

    it('needs the full 1000-tick window before passing', () => {
        const report = analyse({ digits: evenBuilding(1200).slice(-400) });
        expect(report.ranked.every(r => !r.passes)).toBe(true);
    });

    it('analyses Rise/Fall from tick moves', () => {
        const prices = [0];
        for (let i = 1; i < 1200; i++) prices.push(prices[i - 1] + (i % 10 < 6 + (i > 1000 ? 2 : 0) ? 1 : -1));
        const report = analyse({ digits: [], prices, families: ['risefall'] });
        expect(report.best?.label).toBe('RISE');
        expect(movesOf([1, 2, 2, 1])).toEqual([1, 0, -1]);
    });
});

describe('pullback', () => {
    const run = (c: Parameters<typeof pullbackStep>[0], digits: number[]) => {
        let state: TPullback = PULLBACK_START;
        const stages: string[] = [];
        digits.forEach(d => {
            state = pullbackStep(c, state, d);
            stages.push(state.done ? 'fire' : state.stage!);
        });
        return { state, stages };
    };

    it('fires after pullback 1, two ticks on the target side, then pullback 2', () => {
        // Even: 3 odd, 2 even, 2 odd, fire.
        const { state, stages } = run(EVEN, [1, 3, 5, 2, 4, 7, 9]);
        expect(stages).toEqual(['first', 'first', 'confirm', 'confirm', 'second', 'second', 'fire']);
        expect(state.done).toBe(true);
        expect(pullbackPlan({ ...EVEN, label: 'EVEN' })).toBe('3 against, 2 on EVEN, 2 against, then fire');
    });

    it('starts a run again when it is broken', () => {
        // Pullback 1 broken by an even; confirmation broken by an odd; pullback 2 broken by an even.
        const { state, stages } = run(EVEN, [1, 3, 4, 1, 3, 5, 2, 1, 2, 4, 1, 2, 1, 3]);
        expect(stages.join(' ')).toBe(
            'first first first first first confirm confirm confirm confirm second second second second fire'
        );
        expect(state.done).toBe(true);
    });

    it('needs 2 in a row for the first pullback of Over 0/1/2 and Under 9/8/7, counting the barrier digit', () => {
        const UNDER_7 = { contract: 'DIGITUNDER' as const, barrier: 7 };
        expect(pullbackLength(UNDER_7)).toBe(2);
        expect(run(UNDER_7, [7, 8, 1, 2, 9, 7]).state.done).toBe(true);
        const OVER_1 = { contract: 'DIGITOVER' as const, barrier: 1 };
        expect(run(OVER_1, [1, 0, 5, 6, 0, 1]).state.done).toBe(true);
        expect(pullbackLength({ contract: 'DIGITOVER', barrier: 3 })).toBe(3);
        expect(pullbackLength({ contract: 'DIGITUNDER', barrier: 6 })).toBe(3);
    });

    it('needs no pullback for Matches/Differs', () => {
        expect(pullbackLength({ contract: 'DIGITMATCH', barrier: 4 })).toBe(0);
        expect(pullbackLength({ contract: 'DIGITDIFF', barrier: 4 })).toBe(0);
        expect(pullbackStep({ contract: 'DIGITDIFF', barrier: 4 }, PULLBACK_START, 4).done).toBe(true);
    });

    it('describes where the wait is', () => {
        const even = { ...EVEN, label: 'EVEN' };
        expect(pullbackProgress(even, { against: 2, done: false })).toBe('Pullback 1: 2/3');
        expect(pullbackProgress(even, { against: 0, done: false, stage: 'confirm', confirm: 1 })).toBe(
            'Confirming on EVEN: 1/2'
        );
        expect(pullbackProgress(even, { against: 1, done: false, stage: 'second' })).toBe('Pullback 2: 1/2');
    });

    it('counts the run against the signal at the end', () => {
        expect(againstRun(EVEN, [2, 4, 1, 3, 5])).toBe(3);
        expect(againstRun({ contract: 'CALL', barrier: null }, [1, -1, 0, -1])).toBe(3);
    });
});

describe('Rise/Fall samples follow the contract’s tick duration', () => {
    it('reads N-tick contracts, not one-tick moves', () => {
        // Every tick is a small step up, every third a large step down: one-tick moves mostly rise, but every
        // 3-tick window ends lower than it started.
        const prices = [1000];
        for (let i = 1; i < 1500; i++) prices.push(prices[i - 1] + (i % 3 === 0 ? -3 : 1));
        expect(analyse({ digits: [], prices, families: ['risefall'] }).best?.label).toBe('RISE');
        const three = analyse({ digits: [], prices, families: ['risefall'], rise_fall_ticks: 3 });
        expect(three.best?.label).toBe('FALL');
        expect(three.samples).toBe(499);
    });

    it('leaves digit samples alone', () => {
        const digits = Array.from({ length: 1200 }, (_, i) => (i * 7) % 10);
        const one = analyse({ digits, families: ['evenodd'] });
        const five = analyse({ digits, families: ['evenodd'], rise_fall_ticks: 5 });
        expect(five).toEqual(one);
    });
});
