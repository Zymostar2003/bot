import {
    candleFeatures,
    candlePatterns,
    candleReads,
    confidenceOf,
    frameContext,
    MIN_SIMILAR,
    readCandles,
    readWasRight,
    regimeAt,
    structureScore,
    WARMUP,
} from '../candle-reader';
import { TCandle } from '../types';

const c = (open: number, high: number, low: number, close: number, epoch = 0): TCandle => ({
    epoch,
    open,
    high,
    low,
    close,
});

// A seeded random walk of 1-minute candles.
const walk = (n: number, seed = 3, drift = 0) => {
    let s = seed;
    const rnd = () => {
        s = (s * 16807) % 2147483647;
        return s / 2147483647;
    };
    const out: TCandle[] = [];
    let price = 1000;
    for (let i = 0; i < n; i++) {
        const open = price;
        let high = open;
        let low = open;
        for (let k = 0; k < 6; k++) {
            price += (rnd() - 0.5 + drift) * 2;
            high = Math.max(high, price);
            low = Math.min(low, price);
        }
        out.push({ epoch: 1_700_000_000 + i * 60, open, high, low, close: price });
    }
    return out;
};

describe('candle features', () => {
    it('measures body, wicks and move against the ATR', () => {
        // Range 10, body 2 at the top: a long lower wick.
        const f = candleFeatures(c(108, 110, 100, 110), c(105, 109, 104, 108), 5);
        expect(f.body_share).toBeCloseTo(0.2);
        expect(f.lower_share).toBeCloseTo(0.8);
        expect(f.upper_share).toBe(0);
        expect(f.wick_bias).toBeCloseTo(0.8);
        expect(f.move_atr).toBeCloseTo(0.4);
        expect(f.range_atr).toBeCloseTo(2);
        expect(f.breakout).toBe(1); // closed above the previous high
        expect(f.overlap).toBeCloseTo(0.5); // 104-109 of 100-110
    });

    it('scores a long lower wick as bullish and a long upper wick as bearish', () => {
        const hammer = candleFeatures(c(108, 110, 100, 109), undefined, 6);
        const star = candleFeatures(c(102, 110, 100, 101), undefined, 6);
        expect(structureScore(hammer, [])).toBeGreaterThan(0);
        expect(structureScore(star, [])).toBeLessThan(0);
    });
});

describe('candle patterns', () => {
    const patterns = (candle: TCandle, prev?: TCandle, atr = 5, run = 0) =>
        candlePatterns(candle, prev, candleFeatures(candle, prev, atr), run);

    it('finds engulfing candles', () => {
        expect(patterns(c(99, 104, 98.5, 103.5), c(102, 102.5, 99.5, 100))).toContain('bull_engulfing');
        expect(patterns(c(102, 102.5, 97, 98), c(99, 101.5, 98.5, 101))).toContain('bear_engulfing');
    });

    it('finds pin bars, marubozu, inside bars and doji', () => {
        expect(patterns(c(108.5, 110, 100, 109.5))).toContain('hammer');
        expect(patterns(c(101.5, 110, 100, 100.5))).toContain('shooting_star');
        expect(patterns(c(100, 105, 99.9, 104.9))).toContain('bull_marubozu');
        expect(patterns(c(101, 102, 99, 100), c(100, 103, 98, 102))).toContain('inside_bar');
        expect(patterns(c(100, 102, 98, 100.2))).toContain('doji');
    });

    it('calls a big wick at the end of a run a climax', () => {
        // Range 10 (2 ATR), upper wick 8, after price rose 1.5 ATR: a buying climax (bearish).
        expect(patterns(c(101, 110, 100, 102), undefined, 5, 1.5)).toContain('buying_climax');
        // The same candle without a run before it is only a shooting star.
        expect(patterns(c(101, 110, 100, 102), undefined, 5, 0)).not.toContain('buying_climax');
        expect(patterns(c(109, 110, 100, 108), undefined, 5, -1.5)).toContain('selling_climax');
    });
});

describe('context', () => {
    it('tells trending from choppy markets', () => {
        expect(regimeAt(0.5, 0.3)).toBe('trending');
        expect(regimeAt(0.1, 0.3)).toBe('choppy');
        expect(regimeAt(0.5, 0.9)).toBe('choppy'); // candles on top of each other
        expect(regimeAt(0.25, 0.5)).toBe('mixed');
    });

    it('counts the higher frames whose candle is rising or falling', () => {
        // 1-minute candles rising steadily from 10:00: every frame from 5 m to 1 h is rising.
        const start = 1_700_002_800; // on the hour
        const candles = Array.from({ length: 30 }, (_, i) => c(100 + i, 101.2 + i, 99.8 + i, 101 + i, start + i * 60));
        const ctx = frameContext(candles, 60);
        expect(ctx[29]).toEqual({ rise: 5, fall: 0, total: 5 });
        expect(frameContext(candles, 0)[29].total).toBe(0);
    });
});

describe('readCandles', () => {
    it('judges a read by the next candle, a flat close being wrong', () => {
        expect(readWasRight('RISE', 100, 100.1)).toBe(true);
        expect(readWasRight('FALL', 100, 100.1)).toBe(false);
        expect(readWasRight('RISE', 100, 100)).toBe(false);
        expect(readWasRight('FALL', 100, 100)).toBe(false);
    });

    it('pulls a small record toward 50%', () => {
        expect(confidenceOf({ n: 0, hits: 0 })).toBe(0.5);
        expect(confidenceOf({ n: 4, hits: 4 })).toBeLessThan(0.6);
        expect(confidenceOf({ n: 400, hits: 300 })).toBeGreaterThan(0.7);
    });

    it('needs WARMUP candles before reading', () => {
        expect(candleReads(walk(WARMUP))).toEqual([]);
        expect(readCandles(walk(WARMUP)).last).toBeNull();
        expect(candleReads(walk(WARMUP + 5))).toHaveLength(5);
    });

    it('stays near 50% on a random walk and fires little', () => {
        const report = readCandles(walk(1500), { granularity: 60 });
        expect(report.record.n).toBeGreaterThan(100);
        const rate = report.record.hits / report.record.n;
        expect(rate).toBeGreaterThan(0.4);
        expect(rate).toBeLessThan(0.6);
        expect(report.last).not.toBeNull();
    });

    // A trending market made of legs: `up` candles of +step, then `down` candles of −back.
    const legs = (n: number, up: number, down: number, step: number, back: number) => {
        const candles: TCandle[] = [];
        let price = 1000;
        for (let i = 0; i < n; i++) {
            const rising = i % (up + down) < up;
            const open = price;
            price += rising ? step : -back;
            candles.push({
                epoch: 1_700_000_000 + i * 60,
                open,
                high: Math.max(open, price) + 0.3,
                low: Math.min(open, price) - 0.3,
                close: price,
            });
        }
        return candles;
    };

    it('fires once similar reads have been right often enough', () => {
        // Five candles up, one down, again and again: a rise is usually followed by another rise.
        const candles = legs(6 * 80 + 3, 5, 1, 4, 2);
        const read = readCandles(candles, { granularity: 60 }).last!;
        expect(read.regime).toBe('trending');
        expect(read.dir).toBe('RISE');
        expect(read.similar).toBeGreaterThanOrEqual(MIN_SIMILAR);
        expect(read.confidence!).toBeGreaterThan(0.6);
        expect(read.fired).toBe(true);
        expect(read.reason).toBe('');
    });

    it('skips reads in a choppy market unless the candle is a reversal', () => {
        // Three candles up, three down: going nowhere.
        const candles = legs(120, 3, 3, 3, 3);
        const with_dir = candleReads(candles).filter(r => r.dir);
        expect(with_dir.length).toBeGreaterThan(0);
        with_dir.forEach(r => {
            expect(r.regime).toBe('choppy');
            expect(r.filter).toBe('Choppy market');
        });
        const report = readCandles(candles);
        expect(report.last?.fired).toBe(false);
        expect(report.record.n).toBe(0);
    });
});
