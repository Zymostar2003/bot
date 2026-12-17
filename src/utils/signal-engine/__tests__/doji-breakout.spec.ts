import { findDoji } from '../doji';
import { averageTrueRange, findDojiBreakouts, tallyBreakouts } from '../doji-breakout';

const HALF_HOUR = 1800;
const T0 = 1_700_000_000 - (1_700_000_000 % HALF_HOUR);

// 30-minute candles: a doji (100 → 100, wicks 99-101), then the given candles, then one still forming.
const candle = (
    epoch: number,
    open: number,
    close: number,
    high = Math.max(open, close),
    low = Math.min(open, close)
) => ({
    epoch,
    open,
    close,
    high,
    low,
});
const chart = (...after: [number, number, number?, number?][]) => {
    const list = [candle(T0, 100, 100, 101, 99)];
    after.forEach(([open, close, high, low], i) => list.push(candle(T0 + (i + 1) * HALF_HOUR, open, close, high, low)));
    list.push(candle(T0 + (after.length + 1) * HALF_HOUR, 0, 0, 0, 0)); // forming: ignored
    return list;
};
const breakouts = (candles: ReturnType<typeof chart>, share = 0.3) =>
    findDojiBreakouts(candles, findDoji(candles, HALF_HOUR), share);

describe('doji breakout', () => {
    it("averages the true range Wilder's way", () => {
        const atr = averageTrueRange(
            [candle(0, 10, 10, 11, 9), candle(1, 10, 12, 12, 10), candle(2, 12, 12, 13, 11), candle(3, 12, 12, 13, 11)],
            2
        );
        expect(atr).toEqual([2, 2, 2, 2]);
    });

    it('needs a close beyond the wick tip by a share of the ATR, not just a wick through it', () => {
        // ATR here is about 2: the margin is 0.6 above the 101 tip.
        expect(breakouts(chart([100, 100.5, 102, 99.5]))).toEqual([]); // wick through, close inside
        expect(breakouts(chart([100, 101.3, 101.4, 99.6]))).toEqual([]); // closes beyond, but not by the margin
        expect(breakouts(chart([100, 102, 102, 99.6]))).toMatchObject([
            { direction: 'up', time: T0 + HALF_HOUR, price: 102, target: 104, invalid: 100 },
        ]);
    });

    it('scores a breakout 1:1: the target is as far beyond the close as the body is behind it', () => {
        // Breakout close 102, body top 100: fails at 100, target 104.
        const hit = breakouts(chart([100, 102, 102, 100], [102, 103.5, 104.2, 101.5]));
        expect(hit[0]).toMatchObject({ target: 104, invalid: 100, outcome: 'hit', outcome_time: T0 + 2 * HALF_HOUR });

        // Touching the body fails it, close or not.
        const failed = breakouts(chart([100, 102, 102, 100], [102, 101, 102.5, 99.9]));
        expect(failed[0]).toMatchObject({ outcome: 'failed', outcome_time: T0 + 2 * HALF_HOUR });

        // Touching both in one candle: which came first is unknown, so it counts against.
        expect(breakouts(chart([100, 102, 102, 100], [102, 102, 104.5, 99.5]))[0].outcome).toBe('failed');

        const open = breakouts(chart([100, 102, 102, 100], [102, 101, 103, 100.5]));
        expect(open[0]).toMatchObject({ outcome: 'open' });
        expect(open[0].outcome_time).toBeUndefined();
    });

    it('never scores the breakout candle itself', () => {
        expect(breakouts(chart([100, 102, 110, 99.6]))[0].outcome).toBe('open');
    });

    it('breaks down too, and tallies each direction', () => {
        // Breakout close 98, body bottom 100: fails at 100, target 96.
        const down = breakouts(chart([100, 98, 100, 98], [98, 96.5, 98.2, 95.9]));
        expect(down).toMatchObject([{ direction: 'down', target: 96, invalid: 100, outcome: 'hit' }]);
        expect(tallyBreakouts(down)).toEqual({
            up: { hit: 0, failed: 0, open: 0 },
            down: { hit: 1, failed: 0, open: 0 },
        });
    });

    it("ignores the forming candle, and stops watching a doji once the next one's half hour ends", () => {
        // The only close beyond the wicks is on the forming candle.
        const forming = chart([100, 100.2, 100.5, 99.8]);
        forming[forming.length - 1] = candle(forming[forming.length - 1].epoch, 100, 105, 105, 100);
        expect(breakouts(forming)).toEqual([]);

        // A second doji follows the first; a later breakout belongs to it alone.
        const two = chart([100, 100.1, 101, 99], [100, 103, 103, 100]);
        expect(breakouts(two)).toMatchObject([{ doji_start: T0 + HALF_HOUR, direction: 'up' }]);
    });
});
