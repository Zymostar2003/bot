import {
    averageSide,
    canBuildFrame,
    candleGranularity,
    combineDojiAverages,
    DOJI_ALL_FRAMES,
    DOJI_AVERAGE_PERIOD,
    DOJI_FRAMES,
    dojiAverages,
    dojiCandlesNeeded,
    dojiFrames,
    findDojiCrosses,
    frameLabel,
    frameRangeLabel,
    longWicks,
    middleFrame,
    pickDojiFrame,
    readDojiAllFrames,
    readDojiFrame,
    tallyDojiCrosses,
    TDojiAveragePoint,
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

// Minute candles with wicks: some long lower ones, some long upper ones, some short.
const wickyCandles = (count: number, seed: number, offset = 0): TCandle[] => {
    const next = random(seed * 31);
    return minuteCandles(count, seed, offset).map(c => ({
        ...c,
        high: c.high + Math.round(next() * 300) / 100,
        low: c.low - Math.round(next() * 300) / 100,
    }));
};

// The same lines worked out the long way: at each chart candle, the frame candle from the candles of the last frame;
// then each EMA as its weighted sum (the plain average of the first `period`, then k, k(1-k), k(1-k)^2... back), and
// the close line's short EMA step by step.
const slowAverages = (candles: TCandle[], period: number, frame = HALF_HOUR, smoothing = 3): TDojiAveragePoint[] => {
    const frames = candles
        .filter(c => c.epoch - frame + 60 >= candles[0].epoch)
        .map(c => {
            const inside = candles.filter(k => k.epoch > c.epoch - frame && k.epoch <= c.epoch);
            const push = inside.reduce((sum, k) => {
                const body = Math.abs(k.close - k.open);
                const long = Math.max(body, 0.4 * (k.high - k.low));
                const lower = Math.min(k.open, k.close) - k.low;
                const upper = k.high - Math.max(k.open, k.close);
                return sum + (lower > 0 && lower >= long ? lower : 0) - (upper > 0 && upper >= long ? upper : 0);
            }, 0);
            const price = (c.open + c.high + c.low + c.close) / 4;
            return { time: c.epoch, open: inside[0].open, close: price + 0.5 * push };
        });
    const k = 2 / (period + 1);
    const ema = (values: number[], n: number) => {
        const seed = values.slice(0, period).reduce((sum, v) => sum + v, 0) / period;
        let total = seed * (1 - k) ** (n - period + 1);
        for (let m = period; m <= n; m++) total += k * (1 - k) ** (n - m) * values[m];
        return total;
    };
    const k_smooth = 2 / (smoothing + 1);
    let smooth = 0;
    return frames.slice(period - 1).map((f, i) => {
        const close = ema(
            frames.map(x => x.close),
            i + period - 1
        );
        smooth = i === 0 ? close : smooth + k_smooth * (close - smooth);
        return {
            time: f.time,
            open: ema(
                frames.map(x => x.open),
                i + period - 1
            ),
            close: smooth,
        };
    });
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

    it('builds the frame candle ending at each chart candle: its open a frame back and the latest price', () => {
        // Period 1 and no smoothing show the frame candles themselves: 5 one-minute candles make 5 minutes. These
        // candles have no wicks, so the price is the middle of open and close.
        const candles = minuteCandles(12, 4);
        const points = dojiAverages(candles, 300, 1, 1);
        expect(points).toHaveLength(8);
        points.forEach((point, i) => {
            const last = candles[i + 4];
            expect(point.time).toBe(last.epoch);
            expect(point.open).toBe(candles[i].open);
            expect(point.close).toBeCloseTo((last.open + last.close) / 2, 9);
        });
        // A missing chart candle: the frame candle opens at the first one there is.
        const gap = candles.filter((_, i) => i !== 5);
        expect(dojiAverages(gap, 300, 1).find(p => p.time === candles[9].epoch)?.open).toBe(candles[6].open);
    });

    it('reads long wicks: at least as long as the body and 40% of the range', () => {
        const at = (open: number, high: number, low: number, close: number) =>
            longWicks({ epoch: T0, open, high, low, close });
        // A hammer: long lower wick.
        expect(at(10, 10.2, 7, 10.1)).toEqual({ push: 3, lower: true, upper: false });
        // A shooting star: long upper wick.
        expect(at(10, 13, 9.9, 9.9)).toEqual({ push: -3, lower: false, upper: true });
        // A long-legged doji: both, which cancel out.
        expect(at(10, 12, 8, 10)).toEqual({ push: 0, lower: true, upper: true });
        // A wick longer than the body but under 40% of the range, a wick shorter than the body, and a flat candle.
        expect(at(10, 13.5, 8.8, 13)).toEqual({ push: 0, lower: false, upper: false });
        expect(at(10, 14, 9, 13.5)).toEqual({ push: 0, lower: false, upper: false });
        expect(at(10, 10, 10, 10)).toEqual({ push: 0, lower: false, upper: false });
    });

    it('lifts the close line by half of the long lower wicks in the frame and lowers it by half of the upper ones', () => {
        // Half-hour chart candles on half-hour frames, period 1 and no smoothing: the close line is the price plus
        // half its long wicks.
        const candles = [candle(T0, 10, 10.1), { epoch: T0 + 1800, open: 10, high: 10.2, low: 7, close: 10.1 }];
        candles.push({ epoch: T0 + 3600, open: 10, high: 13, low: 9.9, close: 9.9 });
        const points = dojiAverages(candles, HALF_HOUR, 1, 1);
        expect(points[1].close).toBeCloseTo((10 + 10.2 + 7 + 10.1) / 4 + 1.5, 9);
        expect(points[2].close).toBeCloseTo((10 + 13 + 9.9 + 9.9) / 4 - 1.5, 9);
        // The newest frame's long wicks.
        expect(readDojiFrame(candles, HALF_HOUR, 1).wicks).toEqual({ lower: 0, upper: 1 });
        const minutes = wickyCandles(90, 3);
        const wicks = readDojiFrame(minutes, HALF_HOUR).wicks;
        const last_half_hour = minutes.slice(-30).map(longWicks);
        expect(wicks).toEqual({
            lower: last_half_hour.filter(w => w.lower).length,
            upper: last_half_hour.filter(w => w.upper).length,
        });
        expect(readDojiFrame(minutes.slice(0, 20), HALF_HOUR).wicks).toBeNull();
    });

    it('smooths the close line with a short EMA', () => {
        const candles = wickyCandles(200, 9);
        const rough = (values: number[]) =>
            values.slice(2).reduce((sum, v, i) => sum + Math.abs(v - 2 * values[i + 1] + values[i]), 0);
        const smooth = dojiAverages(candles, 300).map(p => p.close);
        const unsmoothed = dojiAverages(candles, 300, DOJI_AVERAGE_PERIOD, 1).map(p => p.close);
        expect(rough(smooth)).toBeLessThan(rough(unsmoothed) * 0.7);
    });

    it('averages them with an EMA, started from the plain average of the first ones', () => {
        // Half-hour chart candles on half-hour frames: each frame candle is a chart candle.
        const candles = [
            candle(T0, 10, 12),
            candle(T0 + 1800, 12, 9),
            candle(T0 + 3600, 9, 15),
            candle(T0 + 5400, 15, 14),
        ];
        // Period 3: k = 0.5. With no wicks the price is the middle of open and close: 11, 10.5, 12, 14.5.
        expect(dojiAverages(candles, HALF_HOUR, 3, 1)).toEqual([
            { time: T0 + 3600, open: 31 / 3, close: 33.5 / 3 },
            { time: T0 + 5400, open: 31 / 6 + 7.5, close: 33.5 / 6 + 7.25 },
        ]);
        // The short EMA starts from the first close and follows it by 2 / (3 + 1).
        const smooth = dojiAverages(candles, HALF_HOUR, 3);
        expect(smooth[1].close).toBeCloseTo(33.5 / 3 + 0.5 * (33.5 / 6 + 7.25 - 33.5 / 3), 9);
    });

    it.each(DOJI_FRAMES)('matches the lines worked out the long way on %ss frames, starting mid frame', frame => {
        for (let seed = 1; seed <= 6; seed++) {
            const candles = wickyCandles(frame >= 3600 ? 200 : 120, seed, seed * 7);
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
});
