import { allWindowPcts, digitPct, ROLLING_WINDOWS, stepDeltas, windowPct } from '../digit-windows';

describe('digit-windows', () => {
    it('gives each digit its share of the digits', () => {
        const pcts = digitPct([1, 1, 2, 3]);
        expect(pcts[1]).toBe(50);
        expect(pcts[2]).toBe(25);
        expect(pcts[0]).toBe(0);
        expect(digitPct([])).toEqual(new Array(10).fill(0));
    });

    it('uses only the last N digits for a window', () => {
        const digits = [...new Array(950).fill(7), ...new Array(50).fill(3)];
        expect(windowPct(digits, 50)[3]).toBe(100);
        expect(windowPct(digits, 1000)[3]).toBe(5);
        expect(windowPct(digits, 100)[7]).toBe(50);
    });

    it('computes every rolling window at once', () => {
        const all = allWindowPcts([...new Array(950).fill(7), ...new Array(50).fill(3)]);
        expect(
            Object.keys(all)
                .map(Number)
                .sort((a, b) => b - a)
        ).toEqual([...ROLLING_WINDOWS]);
        expect(all[50][3]).toBe(100);
        expect(all[300][3]).toBeCloseTo(16.67, 1);
    });

    it('gives the Δ% of each step from one digit to the next', () => {
        const pcts = [10, 20, 5, 0, 0, 0, 0, 0, 0, 0];
        expect(stepDeltas([0, 1, 2, 2], pcts)).toEqual([10, -15, 0]);
        expect(stepDeltas([4], pcts)).toEqual([]);
    });
});
