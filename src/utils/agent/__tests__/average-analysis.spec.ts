import {
    analyseAverages,
    analyseEvenOdd,
    analyseMatchesDiffers,
    analyseOverUnder,
    averagePcts,
    signalText,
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
