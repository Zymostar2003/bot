import { clampWindowSize, computeDigitStats, getExtremes, getLastDigit } from '../digit-utils';

describe('digit-utils', () => {
    it('uses the symbol decimal places so trailing zeros count', () => {
        expect(getLastDigit(1234.5, 2)).toBe(0);
        expect(getLastDigit(1234.57, 2)).toBe(7);
        expect(getLastDigit(6543.1, 3)).toBe(0);
        expect(getLastDigit(98.7654, 4)).toBe(4);
    });

    it('clamps the window between 50 and 5000', () => {
        expect(clampWindowSize(10)).toBe(50);
        expect(clampWindowSize(9000)).toBe(5000);
        expect(clampWindowSize(Number('abc'))).toBe(1000);
        expect(clampWindowSize(777)).toBe(777);
    });

    it('computes percentages and even/odd split', () => {
        const stats = computeDigitStats([0, 1, 2, 2]);
        expect(stats.total).toBe(4);
        expect(stats.percentages[2]).toBe(50);
        expect(stats.even_percentage).toBe(75);
        expect(stats.odd_percentage).toBe(25);
    });

    it('returns zeros for no data and highlights nothing', () => {
        const stats = computeDigitStats([]);
        expect(stats.even_percentage).toBe(0);
        expect(getExtremes(stats.counts)).toEqual({ most: [], least: [] });
    });

    it('marks ties as most/least frequent', () => {
        expect(getExtremes([3, 3, 1, 2, 2, 2, 2, 2, 2, 1])).toEqual({ most: [0, 1], least: [2, 9] });
    });
});
