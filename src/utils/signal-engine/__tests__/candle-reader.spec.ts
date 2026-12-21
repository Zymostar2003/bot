import {
    candleFeatures,
    candleLines,
    candlePatterns,
    candleReads,
    confidenceOf,
    frameContext,
    MIN_SIMILAR,
    readCandles,
    readWasRight,
    regimeAt,
    structureScore,
    TCandleReport,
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

// Legs of clean candles: `up` candles of +step, then `down` candles of −back, with small wicks.
const legs = (n: number, up: number, down: number, step: number, back: number, wick = 0.3) => {
    const candles: TCandle[] = [];
    let price = 1000;
    for (let i = 0; i < n; i++) {
        const rising = i % (up + down) < up;
        const open = price;
        price += rising ? step : -back;
        candles.push({
            epoch: 1_700_000_000 + i * 60,
            open,
            high: Math.max(open, price) + wick,
            low: Math.min(open, price) - wick,
            close: price,
        });
    }
    return candles;
};

const crossesOf = (report: TCandleReport) => report.signals.filter(signal => signal.kind === 'cross');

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

    it('stays near 50% on a random walk', () => {
        const report = readCandles(walk(1500), { granularity: 60 });
        expect(crossesOf(report).length).toBeGreaterThan(20);
        const rate = report.record.hits / report.record.n;
        expect(rate).toBeGreaterThan(0.35);
        expect(rate).toBeLessThan(0.65);
        expect(report.last).not.toBeNull();
        expect(report.fast).toHaveLength(1500 - WARMUP);
    });

    it('judges each signal only on the signals of its kind before it', () => {
        const { signals } = readCandles(walk(1500), { granularity: 60 });
        expect(signals.some(signal => signal.kind === 'breakout')).toBe(true);
        signals.forEach((signal, k) => {
            const before = signals.slice(0, k).filter(o => o.kind === signal.kind && o.dir === signal.dir).length;
            expect(signal.similar).toBe(before);
        });
    });

    it('fires a cross once crosses the same way have been right often enough', () => {
        // Long legs: after the lines cross, price keeps going the same way for many candles.
        const report = readCandles(legs(40 * 22 + 25, 20, 20, 3, 3));
        const cross = report.signal;
        expect(cross?.kind).toBe('cross');
        expect(cross!.similar).toBeGreaterThanOrEqual(MIN_SIMILAR.cross);
        expect(cross!.confidence).toBeGreaterThan(0.6);
        expect(cross!.fired).toBe(true);
        expect(cross!.reason).toBe('');
        expect(report.record.hits / report.record.n).toBeGreaterThan(0.9);
    });

    it('barely crosses where candles pile on top of each other, and never fires there', () => {
        // The same swings of the close, once with clean candles and once with wicks covering the candles around.
        const clean = readCandles(legs(400, 6, 6, 2, 2));
        const piled = readCandles(legs(400, 6, 6, 2, 2, 12));
        expect(crossesOf(clean).length).toBeGreaterThan(20);
        expect(crossesOf(piled).length).toBeLessThan(crossesOf(clean).length / 4);
        crossesOf(piled).forEach(cross => expect(cross.fired).toBe(false));
    });
});

describe('candle lines', () => {
    const trend = (n: number, step: number) =>
        Array.from({ length: n }, (_, i) =>
            c(1000 + i * step, 1000 + (i + 1) * step + 0.2, 1000 + i * step - 0.2, 1000 + (i + 1) * step, i * 60)
        );

    it('puts the fast line above the slow one in a rise and below it in a fall', () => {
        const up = candleLines(trend(80, 2));
        expect(up.fast[79]).toBeGreaterThan(up.slow[79]);
        const down = candleLines(trend(80, -2));
        expect(down.fast[79]).toBeLessThan(down.slow[79]);
    });

    it('moves more on a clean impulse candle than on a doji', () => {
        const flat = Array.from({ length: 40 }, (_, i) => c(1000, 1001, 999, 1000.1, i * 60));
        const impulse = [...flat, c(1000, 1006.1, 999.9, 1006, 40 * 60)];
        const doji = [...flat, c(1000, 1006, 994, 1000.2, 40 * 60)];
        const moved = (candles: TCandle[]) => Math.abs(candleLines(candles).fast[40] - candleLines(candles).fast[39]);
        expect(moved(impulse)).toBeGreaterThan(5 * moved(doji));
    });

    it('is pulled up by a hammer, a dragonfly or a bullish pin bar, and down by a bearish pin bar', () => {
        const flat = Array.from({ length: 40 }, (_, i) => c(1000, 1001, 999, 1000.1, i * 60));
        const after = (candle: TCandle) => candleLines([...flat, { ...candle, epoch: 40 * 60 }]);
        // Each against a plain candle with the same close and no long wick.
        const cases: [TCandle, TCandle, 1 | -1][] = [
            [c(1000.6, 1001.3, 999.2, 1001.2), c(1000.7, 1001.7, 1000.6, 1001.2), 1], // hammer
            [c(1000, 1000.6, 994, 1000.5), c(1000, 1001, 999.9, 1000.5), 1], // dragonfly doji
            [c(1000.2, 1001.1, 994, 1001), c(1000.5, 1001.5, 1000.4, 1001), 1], // bullish pin bar
            [c(1000, 1006, 999.9, 999.95), c(1000.4, 1000.5, 999.4, 999.95), -1], // bearish pin bar
        ];
        cases.forEach(([wick, plain, dir]) => {
            const pulled = after(wick);
            const base = after(plain);
            expect(dir * (pulled.fast[40] - base.fast[40])).toBeGreaterThan(0.1);
            expect(dir * (pulled.slow[40] - base.slow[40])).toBeGreaterThan(0.03);
        });
    });
});

describe('higher-frame dojis in the Candle Reader', () => {
    // 1-minute candles from the top of an hour: `flat` minutes going nowhere (so every 10 m+ candle is a doji),
    // then a clean run of `run` candles of `step`.
    const dojiThenRun = (flat: number, run: number, step: number) => {
        const start = 1_700_002_800;
        const candles: TCandle[] = [];
        for (let i = 0; i < flat; i++) candles.push(c(1000.5, 1002, 999, 1000.5, start + i * 60));
        let price = 1000.5;
        for (let i = 0; i < run; i++) {
            const open = price;
            price += step;
            candles.push(
                c(open, Math.max(open, price) + 0.2, Math.min(open, price) - 0.2, price, start + (flat + i) * 60)
            );
        }
        return candles;
    };

    it('holds crosses while the higher frames are dojis, and reads the breakout', () => {
        const candles = dojiThenRun(120, 6, 2);
        const report = readCandles(candles, { granularity: 60 });
        const breakouts = report.signals.filter(signal => signal.kind === 'breakout');
        expect(breakouts).toHaveLength(1);
        expect(breakouts[0].dir).toBe('RISE');
        expect(breakouts[0].doji_frames).toEqual([600, 900, 1800, 3600]);
        expect(breakouts[0].time).toBe(candles[120].epoch); // the first close above 1002
        crossesOf(report)
            .filter(cross => cross.index < 120)
            .forEach(cross => expect(cross.fired).toBe(false));
        // After the breakout the zone is gone.
        expect(report.doji?.zone).toBeNull();
    });

    it('slows the lines down while the market waits on the dojis', () => {
        const candles = legs(80, 5, 1, 2, 1);
        const waiting = candles.map(() => ({
            zone: null,
            forming: [600, 900],
            frames: [600, 900],
            indecision: true,
            breakout: null,
        }));
        const undecided = candleLines(candles, undefined, waiting);
        const free = candleLines(candles);
        // Both follow the rise, but the undecided lines lag further behind the price.
        const close = candles[79].close;
        expect(close - undecided.fast[79]).toBeGreaterThan(close - free.fast[79]);
        expect(close - undecided.slow[79]).toBeGreaterThan(close - free.slow[79]);
    });
});
