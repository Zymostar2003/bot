import {
    averageSide,
    canBuildFrame,
    candleGranularity,
    combineDojiAverages,
    detectCandlePattern,
    DOJI_ALL_FRAMES,
    DOJI_AVERAGE_PERIOD,
    DOJI_FRAMES,
    DOJI_PATTERN_WEIGHT,
    dojiAverages,
    dojiCandlesNeeded,
    dojiFrames,
    findDojiCrosses,
    frameCandles,
    frameLabel,
    frameRangeLabel,
    middleFrame,
    pickDojiFrame,
    readDojiAllFrames,
    readDojiFrame,
    tallyDojiCrosses,
    TDojiAveragePoint,
    TFrameCandle,
} from '../doji-averages';
import { TCandle } from '../types';

const HALF_HOUR = 1800;
const T0 = 1_700_000_000 - (1_700_000_000 % HALF_HOUR);

const candle = (epoch: number, open: number, close: number): TCandle => ({
    epoch,
    open,
    close,
    high: Math.max(open, close),
    low: Math.min(open, close),
});

// Seeded random numbers, so a failure can be replayed.
const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
};

// One-minute candles that walk from 100, starting `offset` minutes into a half hour.
const minuteCandles = (count: number, seed: number, offset = 0): TCandle[] => {
    const next = random(seed);
    const list: TCandle[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        const open = price;
        price = Math.round((price + (next() - 0.5) * 2) * 100) / 100;
        list.push(candle(T0 + (offset + i) * 60, open, price));
    }
    return list;
};

// The same lines worked out the long way: at each chart candle, the frame candle from the candles of the last frame;
// then each EMA as its weighted sum (the plain average of the first `period`, then k, k(1-k), k(1-k)^2... back).
const slowAverages = (candles: TCandle[], period: number, frame = HALF_HOUR): TDojiAveragePoint[] => {
    const frames = candles
        .filter(c => c.epoch - frame + 60 >= candles[0].epoch)
        .map(c => {
            const inside = candles.filter(k => k.epoch > c.epoch - frame && k.epoch <= c.epoch);
            return { time: c.epoch, open: inside[0].open, close: c.close };
        });
    const k = 2 / (period + 1);
    const ema = (values: number[], n: number) => {
        const seed = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period;
        let total = seed * (1 - k) ** (n - period + 1);
        for (let m = period; m <= n; m++) total += k * (1 - k) ** (n - m) * values[m];
        return total;
    };
    return frames.slice(period - 1).map((f, i) => ({
        time: f.time,
        open: ema(
            frames.map(x => x.open),
            i + period - 1
        ),
        close: ema(
            frames.map(x => x.close),
            i + period - 1
        ),
    }));
};

describe('doji averages', () => {
    it('offers the frames the chart candles group into exactly, and the chart candles above 1 hour', () => {
        expect(DOJI_FRAMES.map(frameLabel)).toEqual(['5m', '10m', '15m', '30m', '1h']);
        expect(dojiFrames(60)).toEqual([300, 600, 900, 1800, 3600]);
        expect(dojiFrames(120)).toEqual([600, 1800, 3600]);
        expect(dojiFrames(180)).toEqual([900, 1800, 3600]);
        expect(dojiFrames(300)).toEqual([300, 600, 900, 1800, 3600]);
        expect(dojiFrames(600)).toEqual([600, 1800, 3600]);
        expect(dojiFrames(900)).toEqual([900, 1800, 3600]);
        expect(dojiFrames(1800)).toEqual([1800, 3600]);
        expect(dojiFrames(3600)).toEqual([3600]);
        expect(dojiFrames(14400)).toEqual([14400]);
        expect(canBuildFrame(600, 300)).toBe(false);
        expect(canBuildFrame(120, 300)).toBe(false);
    });

    it('draws the frame picked, or the next longer one the chart can build', () => {
        expect(pickDojiFrame(60, 300)).toBe(300);
        expect(pickDojiFrame(600, 300)).toBe(600);
        expect(pickDojiFrame(180, 600)).toBe(900);
        expect(pickDojiFrame(1800, 900)).toBe(1800);
        expect(pickDojiFrame(14400, 1800)).toBe(14400);
    });

    it('builds the frame candle ending at each chart candle: its open a frame back and the latest close', () => {
        // Period 1 shows the frame candles themselves: 5 one-minute candles make 5 minutes.
        const candles = minuteCandles(12, 4);
        const points = dojiAverages(candles, 300, 1);
        expect(points).toHaveLength(8);
        points.forEach((point, i) => {
            expect(point).toEqual({ time: candles[i + 4].epoch, open: candles[i].open, close: candles[i + 4].close });
        });
        // A missing chart candle: the frame candle opens at the first one there is.
        const gap = candles.filter((_, i) => i !== 5);
        expect(dojiAverages(gap, 300, 1).find(p => p.time === candles[9].epoch)?.open).toBe(candles[6].open);
    });

    it('averages them with an EMA, started from the plain average of the first ones', () => {
        // Half-hour chart candles on half-hour frames: each frame candle is a chart candle.
        const candles = [
            candle(T0, 10, 12),
            candle(T0 + 1800, 12, 9),
            candle(T0 + 3600, 9, 15),
            candle(T0 + 5400, 15, 14),
        ];
        // Period 3: k = 0.5.
        expect(dojiAverages(candles, HALF_HOUR, 3)).toEqual([
            { time: T0 + 3600, open: 31 / 3, close: 12 },
            { time: T0 + 5400, open: 31 / 6 + 7.5, close: 13 },
        ]);
    });

    it.each(DOJI_FRAMES)('matches the lines worked out the long way on %ss frames, starting mid frame', frame => {
        for (let seed = 1; seed <= 6; seed++) {
            const candles = minuteCandles(frame >= 3600 ? 200 : 120, seed, seed * 7);
            const fast = dojiAverages(candles, frame, 4);
            const slow = slowAverages(candles, 4, frame);
            expect(fast.length).toBeGreaterThan(0);
            expect(fast.length).toBe(slow.length);
            fast.forEach((p, i) => {
                expect(p.time).toBe(slow[i].time);
                expect(p.open).toBeCloseTo(slow[i].open, 9);
                expect(p.close).toBeCloseTo(slow[i].close, 9);
            });
        }
    });

    it(`waits for one frame candle and ${DOJI_AVERAGE_PERIOD} of them by default`, () => {
        const candles = minuteCandles(60, 7);
        expect(dojiAverages(candles, HALF_HOUR)[0].time).toBe(T0 + (29 + DOJI_AVERAGE_PERIOD - 1) * 60);
        expect(dojiCandlesNeeded(60, HALF_HOUR)).toBe(30 + DOJI_AVERAGE_PERIOD - 1);
        expect(dojiCandlesNeeded(HALF_HOUR, HALF_HOUR)).toBe(DOJI_AVERAGE_PERIOD);
        expect(dojiCandlesNeeded(0, HALF_HOUR)).toBe(DOJI_AVERAGE_PERIOD);
        expect(dojiAverages(candles.slice(0, 30 + DOJI_AVERAGE_PERIOD - 2), HALF_HOUR)).toEqual([]);
    });

    it("reads the chart's time frame from the gaps between its candles", () => {
        const candles = minuteCandles(10, 2);
        expect(candleGranularity(candles)).toBe(60);
        expect(candleGranularity([...candles.slice(0, 3), ...candles.slice(6)].reverse())).toBe(60);
        expect(candleGranularity(candles.slice(0, 1))).toBe(0);
    });
});

describe('doji average crosses', () => {
    // 30-minute chart candles with the averages given directly; the last candle is still forming.
    const setup = (closes: number[], gaps: number[]) => {
        const candles = closes.map((close, i) => candle(T0 + i * HALF_HOUR, close, close));
        const averages = gaps.map((gap, i) => ({ time: T0 + i * HALF_HOUR, open: 100, close: 100 + gap }));
        return findDojiCrosses(candles, averages, HALF_HOUR);
    };

    it('marks a Rise where the close line goes above the open line and a Fall where it goes below', () => {
        const crosses = setup([1, 2, 3, 4, 5, 6], [-1, -1, 1, 1, -1, 1]);
        expect(crosses.map(c => [c.direction, c.time - T0])).toEqual([
            ['rise', 2 * HALF_HOUR],
            ['fall', 4 * HALF_HOUR],
        ]);
    });

    it('counts an exact doji as touching despite rounding in the sums, so it marks no false cross', () => {
        // 0.1 + 0.2 sums to 0.30000000000000004: the averages of these opens and closes differ by rounding only.
        expect(averageSide({ open: (0.1 + 0.2) / 2, close: 0.3 / 2 })).toBe(0);
        expect(averageSide({ open: 2263.21, close: 2263.21 + 1e-12 })).toBe(0);
        expect(averageSide({ open: 2263.21, close: 2263.22 })).toBe(1);
        expect(averageSide({ open: 0.5, close: 0.4999 })).toBe(-1);
        const candles = [1, 2, 3, 4, 5].map(i => candle(T0 + i * HALF_HOUR, i, i));
        const averages = candles.map((c, i) => ({
            time: c.epoch,
            open: 100,
            close: 100 + [-1, 1e-13, -1e-13, -1, -1][i],
        }));
        expect(findDojiCrosses(candles, averages, HALF_HOUR)).toEqual([]);
    });

    it('waits for the lines to part after touching, and ignores the candle still forming', () => {
        const touch = setup([1, 2, 3, 4, 5], [-1, 0, 0, 1, 1]);
        expect(touch.map(c => [c.direction, c.time - T0])).toEqual([['rise', 3 * HALF_HOUR]]);
        const bounce = setup([1, 2, 3, 4], [-1, 0, -1, -1]);
        expect(bounce).toEqual([]);
        // The newest candle (still forming) crosses but is not a signal yet.
        expect(setup([1, 2, 3], [-1, -1, 1])).toEqual([]);
    });

    it('scores each cross by the close one half hour later; an unchanged price is lost', () => {
        const rise_won = setup([1, 5, 6, 0], [-1, 1, 1, 1]);
        expect(rise_won[0]).toMatchObject({ direction: 'rise', price: 5, outcome: 'won', outcome_time: T0 + 2 * 1800 });
        const rise_lost = setup([1, 5, 5, 0], [-1, 1, 1, 1]);
        expect(rise_lost[0].outcome).toBe('lost');
        const fall_won = setup([1, 5, 4, 0], [1, -1, -1, -1]);
        expect(fall_won[0].outcome).toBe('won');
        const pending = setup([1, 5, 0], [-1, 1, 1]);
        expect(pending[0].outcome).toBe('open');
        expect(tallyDojiCrosses([...rise_won, ...rise_lost, ...fall_won, ...pending])).toEqual({
            rise: { won: 1, lost: 1, open: 1 },
            fall: { won: 1, lost: 0, open: 0 },
        });
    });

    it.each(DOJI_FRAMES)('scores minute-chart crosses one %ss frame on, not on the next minute', frame => {
        const candles = minuteCandles(900, 3);
        const crosses = findDojiCrosses(candles, dojiAverages(candles, frame, 4), frame);
        expect(crosses.length).toBeGreaterThan(0);
        crosses.forEach(c => {
            if (c.outcome === 'open') return;
            expect(c.outcome_time).toBe(c.time + frame);
            const exit = candles.find(k => k.epoch === c.outcome_time) as TCandle;
            const won = c.direction === 'rise' ? exit.close > c.price : exit.close < c.price;
            expect(c.outcome).toBe(won ? 'won' : 'lost');
        });
    });

    it("reads a frame's side from where its close line is now", () => {
        const candles = minuteCandles(900, 5);
        DOJI_FRAMES.forEach(frame => {
            const read = readDojiFrame(candles, frame, 4);
            const latest = read.averages[read.averages.length - 1];
            expect(read.side).toBe(Math.sign(latest.close - latest.open));
            expect(read.crosses).toEqual(findDojiCrosses(candles, read.averages, frame));
        });
        expect(readDojiFrame(candles.slice(0, 20), 3600).side).toBeNull();
    });

    describe('Avg: every frame together', () => {
        it('averages the open lines and the close lines where every frame has them', () => {
            const a = [
                { time: 1, open: 10, close: 12 },
                { time: 2, open: 11, close: 13 },
                { time: 3, open: 12, close: 11 },
            ];
            const b = [
                { time: 2, open: 20, close: 18 },
                { time: 3, open: 21, close: 19 },
            ];
            expect(combineDojiAverages([a, b])).toEqual([
                { time: 2, open: 15.5, close: 15.5 },
                { time: 3, open: 16.5, close: 15 },
            ]);
            // A frame without lines yet holds the average back.
            expect(combineDojiAverages([a, []])).toEqual([]);
            expect(combineDojiAverages([])).toEqual([]);
        });

        it('scores its crosses over the middle frame and labels the frames it spans', () => {
            expect(middleFrame([3600, 300, 900, 600, 1800])).toBe(900);
            expect(middleFrame([900, 1800, 3600])).toBe(1800);
            expect(middleFrame([1800, 3600])).toBe(1800);
            expect(frameRangeLabel([300, 600, 900, 1800, 3600])).toBe('5m–1h');
            expect(frameRangeLabel([1800])).toBe('30m');
        });

        it('reads the frames together like one frame: lines, crosses one middle frame on, and the side now', () => {
            const candles = minuteCandles(1200, 5);
            const reads = DOJI_FRAMES.map(frame => readDojiFrame(candles, frame, 4));
            const all = readDojiAllFrames(candles, reads);
            expect(all).toMatchObject({ frame: DOJI_ALL_FRAMES, horizon: 900 });
            // It starts once the longest frame (1 hour) has its lines.
            const hour = reads[reads.length - 1].averages;
            expect(all.averages[0].time).toBe(hour[0].time);
            expect(all.averages).toHaveLength(hour.length);
            all.averages.forEach(point => {
                const at = reads.map(read => read.averages.find(p => p.time === point.time) as TDojiAveragePoint);
                expect(point.open).toBeCloseTo(at.reduce((sum, p) => sum + p.open, 0) / at.length, 9);
                expect(point.close).toBeCloseTo(at.reduce((sum, p) => sum + p.close, 0) / at.length, 9);
            });
            expect(all.crosses).toEqual(findDojiCrosses(candles, all.averages, 900));
            expect(all.crosses.length).toBeGreaterThan(0);
            all.crosses.filter(c => c.outcome !== 'open').forEach(c => expect(c.outcome_time).toBe(c.time + 900));
            const latest = all.averages[all.averages.length - 1];
            expect(all.side).toBe(averageSide(latest));
        });
    });

    describe('HOLC lines', () => {
        const k = (open: number, high: number, low: number, close: number, time = 0): TFrameCandle => ({
            time,
            open,
            high,
            low,
            close,
        });

        it('builds each frame candle from the open, highest high, lowest low and last close of the frame', () => {
            const candles = minuteCandles(90, 11).map((c, i) => ({
                ...c,
                high: c.high + (i % 7),
                low: c.low - (i % 5),
            }));
            const frames = frameCandles(candles, HALF_HOUR);
            expect(frames[0].time).toBe(candles[29].epoch);
            expect(frames).toHaveLength(61);
            frames.forEach(f => {
                const inside = candles.filter(c => c.epoch > f.time - HALF_HOUR && c.epoch <= f.time);
                expect(f).toEqual({
                    time: f.time,
                    open: inside[0].open,
                    high: Math.max(...inside.map(c => c.high)),
                    low: Math.min(...inside.map(c => c.low)),
                    close: inside[inside.length - 1].close,
                });
            });
        });

        it('reads the candlestick patterns', () => {
            const down = k(110, 111, 99, 100);
            const up = k(100, 111, 99, 110);
            expect(detectCandlePattern(k(99, 113, 98, 112), down)).toEqual({ key: 'bullish_engulfing', score: 1 });
            expect(detectCandlePattern(k(111, 112, 97, 98), up)).toEqual({ key: 'bearish_engulfing', score: -1 });
            expect(detectCandlePattern(k(100, 101, 90, 100.5), down)).toEqual({ key: 'hammer', score: 0.7 });
            expect(detectCandlePattern(k(110, 120, 109.7, 109.8), up)).toEqual({ key: 'shooting_star', score: -0.7 });
            // A big fall, a small candle, then a rise past the middle of the fall.
            expect(detectCandlePattern(k(96, 108, 95, 107), k(97, 99, 95, 96.5), k(110, 110, 97, 98))).toEqual({
                key: 'morning_star',
                score: 1,
            });
            expect(detectCandlePattern(k(104, 105, 92, 93), k(103, 105, 101, 103.5), k(90, 103, 90, 102))).toEqual({
                key: 'evening_star',
                score: -1,
            });
            expect(detectCandlePattern(k(104, 107, 103, 106), k(102, 105, 101, 104), k(100, 103, 99, 102))).toEqual({
                key: 'three_soldiers',
                score: 0.6,
            });
            expect(detectCandlePattern(k(100, 110.2, 99.9, 110))).toEqual({ key: 'bullish_marubozu', score: 0.5 });
            expect(detectCandlePattern(k(105, 110, 100, 105.2))).toEqual({ key: 'doji', score: 0 });
            expect(detectCandlePattern(k(100, 110, 98, 104))).toBeNull();
            expect(detectCandlePattern(k(100, 100, 100, 100))).toBeNull();
        });

        it('feeds the lines Heikin-Ashi candles, pushed by the pattern', () => {
            const candles = minuteCandles(120, 3).map((c, i) => ({
                ...c,
                high: c.high + (i % 3),
                low: c.low - (i % 4),
            }));
            const frame = 300;
            const frames = frameCandles(candles, frame);
            const by_time = new Map(frames.map(f => [f.time, f]));
            const ha = new Map<number, { open: number; close: number }>();
            const expected = frames.map(f => {
                const close = (f.open + f.high + f.low + f.close) / 4;
                const before = ha.get(f.time - frame);
                const open = before ? (before.open + before.close) / 2 : (f.open + f.close) / 2;
                ha.set(f.time, { open, close });
                const pattern = detectCandlePattern(f, by_time.get(f.time - frame), by_time.get(f.time - 2 * frame));
                return {
                    time: f.time,
                    open,
                    close: close + (pattern?.score ?? 0) * DOJI_PATTERN_WEIGHT * (f.high - f.low),
                };
            });
            // With a period of 1 the lines are the inputs themselves.
            const points = dojiAverages(candles, frame, 1, 'holc');
            expect(points).toHaveLength(expected.length);
            points.forEach((p, i) => {
                expect(p.time).toBe(expected[i].time);
                expect(p.open).toBeCloseTo(expected[i].open, 9);
                expect(p.close).toBeCloseTo(expected[i].close, 9);
            });
            expect(points.some(p => p.pattern && p.pattern.score !== 0)).toBe(true);
            // Plain lines carry no patterns.
            expect(dojiAverages(candles, frame, 1).some(p => p.pattern)).toBe(false);
        });

        it('tags a cross with a pattern pointing its way and reads the newest pattern', () => {
            const candles = minuteCandles(1200, 5);
            const reads = DOJI_FRAMES.map(frame => readDojiFrame(candles, frame, 4, 'holc'));
            reads.forEach(read => {
                read.crosses
                    .filter(c => c.pattern)
                    .forEach(c => expect(Math.sign(c.pattern?.score ?? 0)).toBe(c.direction === 'rise' ? 1 : -1));
                const latest = read.averages[read.averages.length - 1];
                expect(read.pattern).toEqual(latest.pattern ?? null);
            });
            expect(reads.some(read => read.crosses.some(c => c.pattern))).toBe(true);
            const all = readDojiAllFrames(candles, reads);
            const strongest = Math.max(...reads.map(read => Math.abs(read.pattern?.score ?? -1)));
            if (strongest >= 0) {
                expect(Math.abs(all.pattern?.score ?? NaN)).toBe(strongest);
                expect(reads.find(read => read.frame === all.pattern_frame)?.pattern).toEqual(all.pattern);
            }
        });
    });
});
