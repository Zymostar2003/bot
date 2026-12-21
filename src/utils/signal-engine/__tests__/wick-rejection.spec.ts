import { TCandle } from '../types';
import { DOJI_LINE_WARMUP, dojiLine, rejectionOf, rejections } from '../wick-rejection';

const c = (open: number, high: number, low: number, close: number, epoch = 0): TCandle => ({
    epoch,
    open,
    high,
    low,
    close,
});

// Quiet candles that are none of the three shapes: a body of a fifth of the range, wicks on both sides.
const quiet = (n: number, start = 0): TCandle[] =>
    Array.from({ length: n }, (_, i) =>
        i % 2 ? c(100.1, 100.3, 99.8, 100, (start + i) * 60) : c(100, 100.3, 99.8, 100.1, (start + i) * 60)
    );

const withCandle = (candle: Omit<TCandle, 'epoch'>, at = 20, n = 40): TCandle[] => {
    const candles = quiet(n);
    candles[at] = { ...candle, epoch: candles[at].epoch };
    return candles;
};

describe('wick rejection shapes', () => {
    it('finds a dragonfly doji: almost no body and a long lower wick', () => {
        expect(rejectionOf(c(10, 10.05, 9, 10.05), undefined, 1)).toMatchObject({ pattern: 'dragonfly', dir: 1 });
    });

    it('finds a pin bar either way when its wick pokes past the candle before', () => {
        const bull = rejectionOf(c(10.2, 10.5, 9, 10.4), c(10, 10.5, 9.8, 10.2), 1);
        expect(bull).toMatchObject({ pattern: 'pin_bar', dir: 1 });
        expect(bull?.strength).toBeCloseTo(0.8);
        const bear = rejectionOf(c(9.8, 11, 9.5, 9.6), c(9.6, 10.2, 9.5, 10), 1);
        expect(bear).toMatchObject({ pattern: 'pin_bar', dir: -1 });
    });

    it('finds a hammer: a small body on top of a lower wick at least twice its size', () => {
        // The wick does not poke below the candle before, so it is not a pin bar.
        expect(rejectionOf(c(10, 10.35, 9.2, 10.3), c(9.5, 10.5, 9, 10), 1)).toMatchObject({
            pattern: 'hammer',
            dir: 1,
        });
    });

    it('marks nothing else', () => {
        // A long upper wick that stays under the candle before: no bearish pin bar, and no other bearish shape counts.
        expect(rejectionOf(c(9.8, 11, 9.5, 9.6), c(10, 12, 9.5, 11), 1)).toBeNull();
        expect(rejectionOf(c(10, 10.5, 9.5, 10.4), c(10, 10.5, 9.5, 10), 1)).toBeNull();
        expect(rejectionOf(c(10, 10, 10, 10), undefined, 1)).toBeNull();
        // Too small next to the average range.
        expect(rejectionOf(c(10, 10.05, 9, 10.05), undefined, 10)).toBeNull();
    });

    it('reads prices sent as strings', () => {
        const as_text = { open: '10', high: '10.05', low: '9', close: '10.05', epoch: 0 } as unknown as TCandle;
        expect(rejectionOf(as_text, undefined, 1)).toMatchObject({ pattern: 'dragonfly' });
    });

    it('checks every candle against its own average range', () => {
        const candles = withCandle({ open: 100, high: 100.3, low: 99.2, close: 100.25 });
        const found = rejections(candles);
        expect(found[20]).toMatchObject({ dir: 1 });
        expect(found.filter(Boolean)).toHaveLength(1);
    });
});

describe('Doji line', () => {
    it('starts after the warm-up, one point per candle', () => {
        expect(dojiLine(quiet(DOJI_LINE_WARMUP))).toEqual([]);
        const line = dojiLine(quiet(40));
        expect(line).toHaveLength(40 - DOJI_LINE_WARMUP);
        expect(line[0].time).toBe(DOJI_LINE_WARMUP * 60);
        line.forEach(p => expect(p.value).toBeGreaterThan(99.9));
    });

    it('bends up after a long lower wick and down after a long upper one', () => {
        // The same close in each case, so only the wick makes the difference.
        const plain = dojiLine(withCandle({ open: 100.05, high: 100.35, low: 99.95, close: 100.25 }));
        const bull = dojiLine(withCandle({ open: 100, high: 100.3, low: 99.2, close: 100.25 }));
        const bear = dojiLine(withCandle({ open: 100.25, high: 101.3, low: 99.95, close: 100.15 }));
        const plain_bear = dojiLine(withCandle({ open: 100.05, high: 100.35, low: 99.95, close: 100.15 }));
        const at = 20 - DOJI_LINE_WARMUP + 2;
        expect(bull[at].value).toBeGreaterThan(plain[at].value + 0.1);
        expect(bear[at].value).toBeLessThan(plain_bear[at].value - 0.1);
        // ...and drifts back toward the closes afterwards.
        expect(bull[bull.length - 1].value - plain[plain.length - 1].value).toBeLessThan(bull[at].value - plain[at].value);
    });
});
