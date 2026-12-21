import { calcOpenLine, calcRejectionLine, confirmsCross, rejectionOf } from '../candle-lines';

const candle = (open: number, high: number, low: number, close: number, epoch = 0) => ({
    epoch,
    open,
    high,
    low,
    close,
});

describe('candle-lines', () => {
    it('puts a hammer near its low and a shooting star near its high', () => {
        const hammer = rejectionOf(candle(9.5, 10, 0, 10));
        expect(hammer.price).toBeLessThan(2);
        expect(hammer.weight).toBeCloseTo(0.95);

        const star = rejectionOf(candle(0.5, 10, 0, 0));
        expect(star.price).toBeGreaterThan(8);
        expect(star.weight).toBeCloseTo(0.95);
    });

    it('puts a doji with even wicks at its body middle, with full weight', () => {
        const doji = rejectionOf(candle(5, 10, 0, 5));
        expect(doji.price).toBe(5);
        expect(doji.weight).toBe(1);
    });

    it('barely counts a full-bodied candle', () => {
        expect(rejectionOf(candle(0, 10, 0, 10)).weight).toBe(0.05);
        expect(rejectionOf(candle(5, 5, 5, 5))).toEqual({ price: 5, weight: 0.05 });
    });

    it('averages the last candles by how much they are pin bars or dojis', () => {
        const candles = [
            candle(0, 10, 0, 10, 1), // full body, rejection 5, weight 0.05
            candle(9.5, 10, 0, 10, 2), // hammer
            candle(5, 10, 0, 5, 3), // doji at 5
        ];
        const line = calcRejectionLine(candles, 2);
        expect(line.map(p => p.time)).toEqual([2, 3]);
        const hammer = rejectionOf(candles[1]);
        const first = (0.05 * 5 + hammer.weight * hammer.price) / (0.05 + hammer.weight);
        expect(line[0].value).toBeCloseTo(first);
        expect(line[1].value).toBeCloseTo((hammer.weight * hammer.price + 5) / (hammer.weight + 1));
        expect(calcRejectionLine(candles, 5)).toEqual([]);
    });

    it('confirms a cross only with price on its side of the line', () => {
        expect(confirmsCross('BUY', 11, 10)).toBe(true);
        expect(confirmsCross('BUY', 9, 10)).toBe(false);
        expect(confirmsCross('SELL', 9, 10)).toBe(true);
        expect(confirmsCross('SELL', 11, 10)).toBe(false);
        expect(confirmsCross('BUY', 9, undefined)).toBe(true);
    });

    it('averages the opens of the 30-minute frame ending at each candle', () => {
        // 1-minute candles opening at 0, 1, 2, ...: the frame ending at candle i opens at candle i - 29.
        const candles = Array.from({ length: 45 }, (_, i) => candle(i, i + 1, i - 1, i + 0.5, 60 * i));
        const line = calcOpenLine(candles, 60, 1800, 8);
        // First full frame ends at candle 29; the EMA starts at the 8th one (candle 36) from the plain average.
        expect(line[0]).toEqual({ time: 60 * 36, value: (0 + 1 + 2 + 3 + 4 + 5 + 6 + 7) / 8 });
        const k = 2 / 9;
        expect(line[1].value).toBeCloseTo(3.5 + k * (8 - 3.5));
        expect(line).toHaveLength(45 - 36);
        // It runs behind the price: well below the latest close on a rising market.
        expect(line[line.length - 1].value).toBeLessThan(candles[44].close - 25);
    });

    it('uses the chart candles themselves on a chart of 30 minutes or more', () => {
        const candles = [10, 20, 30].map((open, i) => candle(open, open + 1, open - 1, open, 3600 * i));
        expect(calcOpenLine(candles, 3600, 1800, 2)).toEqual([
            { time: 3600, value: 15 },
            { time: 7200, value: 15 + (2 / 3) * (30 - 15) },
        ]);
        expect(calcOpenLine(candles, 0)).toEqual([]);
    });
});
