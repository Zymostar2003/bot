import {
    analyseAverages,
    analyseEvenOdd,
    analyseMatchesDiffers,
    analyseOverUnder,
    analyseWindows,
    averagePcts,
    CONFIRM_TICKS,
    isConfirmed,
    nextStreaks,
    pickChance,
    signalText,
    TStreaks,
} from '../average-analysis';

const FLAT = new Array(10).fill(10);

describe('averagePcts', () => {
    it('averages each digit over the windows', () => {
        const a = [20, 0, 10, 10, 10, 10, 10, 10, 10, 10];
        const b = [0, 20, 10, 10, 10, 10, 10, 10, 10, 10];
        expect(averagePcts([a, b])).toEqual(FLAT);
    });

    it('gives zeros with no windows', () => {
        expect(averagePcts([])).toEqual(new Array(10).fill(0));
    });
});

describe('analyseEvenOdd', () => {
    it('picks the side with more and signals from +2 points', () => {
        const avg = [12, 9, 11, 9, 11, 9, 10, 9, 10, 10]; // even 54, odd 46
        expect(analyseEvenOdd(avg)).toMatchObject({
            contract: 'DIGITEVEN',
            barrier: null,
            chance: 54,
            edge: 4,
            is_signal: true,
        });
    });

    it('is not a signal on a flat market', () => {
        expect(analyseEvenOdd(FLAT).is_signal).toBe(false);
    });
});

describe('analyseOverUnder', () => {
    it('finds the barrier furthest above the fair chance', () => {
        // Digits 0-2 rare, so Over 2 wins on 3-9: 90% against a fair 70%.
        const avg = [4, 3, 3, 13, 13, 13, 13, 13, 13, 12];
        expect(analyseOverUnder(avg)).toMatchObject({ contract: 'DIGITOVER', barrier: 2, chance: 90, is_signal: true });
    });

    it('can pick Under', () => {
        const avg = [13, 13, 13, 13, 13, 13, 12, 4, 3, 3];
        const s = analyseOverUnder(avg);
        expect(s.contract).toBe('DIGITUNDER');
        expect(s.barrier).toBe(7);
        expect(s.is_signal).toBe(true);
    });
});

describe('analyseMatchesDiffers', () => {
    it('picks Differs on the rarest digit', () => {
        const avg = [10, 10, 10, 10, 6, 11, 11, 11, 11, 10];
        expect(analyseMatchesDiffers(avg)).toMatchObject({
            contract: 'DIGITDIFF',
            barrier: 4,
            chance: 94,
            edge: 4,
            is_signal: true,
        });
    });

    it('picks Matches when the hottest digit stands out more', () => {
        const avg = [16, 9, 9, 9, 9, 9, 10, 10, 10, 9];
        expect(analyseMatchesDiffers(avg)).toMatchObject({ contract: 'DIGITMATCH', barrier: 0, edge: 6 });
    });
});

describe('analyseAverages', () => {
    it('returns one pick per contract group', () => {
        expect(analyseAverages(FLAT).map(s => s.group)).toEqual(['evenodd', 'overunder', 'matchesdiffers']);
    });

    it('writes the pick as text', () => {
        expect(signalText({ contract: 'DIGITEVEN', barrier: null })).toBe('Even');
        expect(signalText({ contract: 'DIGITOVER', barrier: 3 })).toBe('Over 3');
    });
});

describe('pickChance', () => {
    it('gives the chance and fair chance of each contract', () => {
        const pcts = [5, 5, 10, 10, 10, 10, 10, 10, 15, 15];
        expect(pickChance(pcts, 'DIGITEVEN', null)).toEqual({ chance: 50, fair: 50 });
        expect(pickChance(pcts, 'DIGITOVER', 1)).toEqual({ chance: 90, fair: 80 });
        expect(pickChance(pcts, 'DIGITUNDER', 2)).toEqual({ chance: 10, fair: 20 });
        expect(pickChance(pcts, 'DIGITDIFF', 0)).toEqual({ chance: 95, fair: 90 });
        expect(pickChance(pcts, 'DIGITMATCH', 9)).toEqual({ chance: 15, fair: 10 });
    });
});

describe('analyseWindows (alignment)', () => {
    const EVEN_HEAVY = [12, 8, 12, 8, 12, 8, 12, 8, 12, 8]; // even 60%

    it('is a signal when the pick has an edge in every window', () => {
        const even = analyseWindows([EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY])[0];
        expect(even).toMatchObject({ contract: 'DIGITEVEN', is_aligned: true, is_signal: true });
        expect(even.window_edges).toEqual([10, 10, 10, 10, 10]);
    });

    it('is not a signal when one window disagrees, even with a strong average', () => {
        const odd_heavy = [8, 12, 8, 12, 8, 12, 8, 12, 8, 12]; // even 40%
        const even = analyseWindows([EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, odd_heavy])[0];
        expect(even.contract).toBe('DIGITEVEN');
        expect(even.edge).toBeGreaterThanOrEqual(2);
        expect(even.is_aligned).toBe(false);
        expect(even.is_signal).toBe(false);
        expect(even.window_edges[4]).toBe(-10);
    });
});

describe('nextStreaks / isConfirmed', () => {
    const EVEN_HEAVY = [12, 8, 12, 8, 12, 8, 12, 8, 12, 8];
    const FLAT_WINDOWS = [FLAT, FLAT, FLAT, FLAT, FLAT];
    const signals = analyseWindows([EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY, EVEN_HEAVY]);

    it('confirms a signal only after it holds for CONFIRM_TICKS ticks', () => {
        let streaks: TStreaks = {};
        for (let i = 1; i < CONFIRM_TICKS; i++) {
            streaks = nextStreaks(streaks, signals);
            expect(streaks.evenodd?.count).toBe(i);
            expect(isConfirmed(signals[0], streaks)).toBe(false);
        }
        streaks = nextStreaks(streaks, signals);
        expect(isConfirmed(signals[0], streaks)).toBe(true);
    });

    it('starts again when the signal drops', () => {
        let streaks: TStreaks = {};
        for (let i = 0; i < CONFIRM_TICKS; i++) streaks = nextStreaks(streaks, signals);
        streaks = nextStreaks(streaks, analyseWindows(FLAT_WINDOWS));
        expect(streaks.evenodd?.count).toBe(0);
        streaks = nextStreaks(streaks, signals);
        expect(streaks.evenodd?.count).toBe(1);
        expect(isConfirmed(signals[0], streaks)).toBe(false);
    });

    it('starts again when the pick changes', () => {
        const odd_heavy = [8, 12, 8, 12, 8, 12, 8, 12, 8, 12];
        const odd = analyseWindows([odd_heavy, odd_heavy, odd_heavy, odd_heavy, odd_heavy]);
        let streaks: TStreaks = {};
        for (let i = 0; i < CONFIRM_TICKS; i++) streaks = nextStreaks(streaks, signals);
        streaks = nextStreaks(streaks, odd);
        expect(streaks.evenodd).toEqual({ key: 'DIGITODD:', count: 1 });
    });
});
