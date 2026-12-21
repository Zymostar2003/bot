import { bodyOf, calcBodyLine, calcRejectionLine, confirmsCross, rejectionOf } from '../candle-lines';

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

    it('counts strong-body candles at their close, and barely counts pin bars and dojis', () => {
        expect(bodyOf(candle(0, 10, 0, 10))).toEqual({ price: 10, weight: 1 });
        expect(bodyOf(candle(10, 10.5, -0.5, 0))).toEqual({ price: 0, weight: 10 / 11 });
        expect(bodyOf(candle(5, 10, 0, 5)).weight).toBe(0.05);
        expect(bodyOf(candle(9.5, 10, 0, 10)).weight).toBe(0.05);
        expect(bodyOf(candle(5, 5, 5, 5))).toEqual({ price: 5, weight: 0.05 });
    });

    it('averages closes by body strength', () => {
        const candles = [
            candle(0, 10, 0, 10, 1), // marubozu up, close 10, weight 1
            candle(5, 10, 0, 5, 2), // doji, close 5, weight 0.05
            candle(10, 10, 4, 4, 3), // strong down, close 4, weight 1
        ];
        const line = calcBodyLine(candles, 2);
        expect(line.map(p => p.time)).toEqual([2, 3]);
        expect(line[0].value).toBeCloseTo((10 + 0.05 * 5) / 1.05);
        expect(line[1].value).toBeCloseTo((0.05 * 5 + 4) / 1.05);
        // The opposite of the pin bar / doji line on the same candles.
        expect(calcRejectionLine(candles, 2)[0].value).toBeLessThan(line[0].value);
    });
});
