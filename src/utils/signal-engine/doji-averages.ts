import { TCandle } from './types';

// The doji strategy as two moving averages on the Signal Engine chart, on a frame of 5, 10, 15 or 30 minutes or 1 hour,
// or ("Avg") every frame's lines averaged into one pair.
//
// At every chart candle, the frame candle is the one ending there: the last 30 minutes (or 5, 10, 15 minutes or 1 hour)
// of chart candles, with its open, high, low and close. One line is an EMA of 8 of the frame candles' opens, the other
// an EMA of 8 of their closes, so both follow the price like Graviton and Pulse: the close line tracks the price, and
// the open line is where the price was a frame earlier.
//
// With HOLC on (the default), each frame candle goes in as a Heikin-Ashi candle built from all four prices and from
// the frame candles before it: its close is the mean of open, high, low and close, its open the midpoint of the
// previous frame candle's Heikin-Ashi open and close. A candlestick pattern on the last three frame candles (an
// engulfing, a hammer, a morning star...) then pushes the close input towards its side by up to half the frame
// candle's range. On real candles this about halves the crosses in choppy stretches; HOLC off draws the plain lines.
//
// The gap between the lines is the averaged body of those frame candles (close minus open). Where the lines cross that
// body is zero: the averaged candle is a doji. The close line crossing above the open line is a Rise signal, crossing
// below it a Fall signal. Each cross in the loaded history is scored by the close one frame later, so the score
// shows whether crosses on this market do better than a coin flip.

/** The frames the averages can be built on: 5, 10, 15, 30 minutes and 1 hour. */
export const DOJI_FRAMES = [300, 600, 900, 1800, 3600];
export const DOJI_DEFAULT_FRAME = 1800;
/** How many frame candles each line averages (an EMA of this length). */
export const DOJI_AVERAGE_PERIOD = 8;

/** How the frame candles go into the lines: Heikin-Ashi HOLC with candlestick patterns, or plain open and close. */
export type TDojiLineMode = 'holc' | 'plain';
export const DOJI_DEFAULT_MODE: TDojiLineMode = 'holc';
/** How far the strongest pattern pushes the close input: this share of the frame candle's range (at a score of 1). */
export const DOJI_PATTERN_WEIGHT = 0.5;

export type TCandlePatternKey =
    | 'bullish_engulfing'
    | 'bearish_engulfing'
    | 'morning_star'
    | 'evening_star'
    | 'hammer'
    | 'shooting_star'
    | 'three_soldiers'
    | 'three_crows'
    | 'bullish_marubozu'
    | 'bearish_marubozu'
    | 'doji';
/** A candlestick pattern and its pull: 1 strongly up, -1 strongly down, 0 undecided (a doji). */
export type TCandlePattern = { key: TCandlePatternKey; score: number };
export type TFrameCandle = { time: number; open: number; high: number; low: number; close: number };

export type TDojiAveragePoint = {
    time: number;
    open: number;
    close: number;
    /** The pattern the frame candle ending here made with the two before it (HOLC lines only). */
    pattern?: TCandlePattern;
};
export type TDojiCrossDirection = 'rise' | 'fall';
export type TDojiCrossOutcome = 'won' | 'lost' | 'open';

export type TDojiCross = {
    /** The chart candle on whose close the lines crossed. */
    time: number;
    direction: TDojiCrossDirection;
    /** That candle's close. */
    price: number;
    outcome: TDojiCrossOutcome;
    /** The candle whose close, one frame on, settled it. */
    outcome_time?: number;
    /** A pattern on that candle pointing the same way as the cross. */
    pattern?: TCandlePattern;
};

export type TDojiCrossTally = { won: number; lost: number; open: number };
export type TDojiCrossStats = Record<TDojiCrossDirection, TDojiCrossTally>;

/** Whether the chart's candles group exactly into candles of `frame` (a frame shorter than a chart candle can't). */
export const canBuildFrame = (granularity: number, frame: number) =>
    granularity > 0 && frame >= granularity && frame % granularity === 0;

/**
 * The frames the chart's time frame can build (e.g. 15 min, 30 min and 1 hour on a 15-minute chart); above 1 hour,
 * the chart's own candles.
 */
export const dojiFrames = (granularity: number): number[] => {
    const frames = DOJI_FRAMES.filter(frame => canBuildFrame(granularity, frame));
    return frames.length || granularity <= 0 ? frames : [granularity];
};

/** The frame to draw: the one picked if the chart can build it, else the next longer one it can (or the longest). */
export const pickDojiFrame = (granularity: number, wanted: number): number | undefined => {
    const frames = dojiFrames(granularity);
    return frames.includes(wanted) ? wanted : (frames.find(f => f > wanted) ?? frames[frames.length - 1]);
};

/** How many chart candles the lines of `frame` need before they start: one frame candle, then `period` of them. */
export const dojiCandlesNeeded = (granularity: number, frame: number, period = DOJI_AVERAGE_PERIOD) =>
    (granularity > 0 ? Math.max(1, Math.round(frame / granularity)) : 1) + period - 1;

/** "30m", or "1h" for an hour or more. */
export const frameLabel = (seconds: number) => (seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`);

const byTime = (candles: TCandle[]) => [...candles].sort((a, b) => a.epoch - b.epoch);

/**
 * Which side of the open line the close line is on: 1 above, -1 below, 0 touching. Sums of prices carry rounding
 * noise (about 1e-13), so a gap far below any price step counts as touching: otherwise an exact doji could come out
 * a hair above or below depending on the order of the additions, and mark a false Rise and Fall.
 */
export const averageSide = (point: Pick<TDojiAveragePoint, 'open' | 'close'>): 1 | -1 | 0 => {
    const gap = point.close - point.open;
    if (Math.abs(gap) <= 1e-9 * Math.max(1, Math.abs(point.open))) return 0;
    return gap > 0 ? 1 : -1;
};

/** The chart's time frame: the shortest gap between two of its candles (0 for fewer than two). */
export const candleGranularity = (candles: TCandle[]) => {
    const sorted = byTime(candles);
    let step = 0;
    for (let i = 1; i < sorted.length; i++) {
        const gap = sorted[i].epoch - sorted[i - 1].epoch;
        if (gap > 0 && (!step || gap < step)) step = gap;
    }
    return step;
};

/**
 * The frame candle ending at every chart candle (oldest first): the last `frame` seconds of chart candles, with the
 * first one's open, the highest high, the lowest low and the last close. A frame candle cut off by the start of the
 * history is left out: its open would be wrong.
 */
export const frameCandles = (candles: TCandle[], frame: number): TFrameCandle[] => {
    if (!candles.length || frame <= 0) return [];
    const sorted = byTime(candles);
    const step = candleGranularity(sorted) || frame;
    const first_epoch = sorted[0].epoch;
    const result: TFrameCandle[] = [];
    // Indexes of the window's candles with falling highs and rising lows: the front is the window's high (low).
    const highs: number[] = [];
    const lows: number[] = [];
    let start = 0;
    sorted.forEach((candle, i) => {
        while (sorted[start].epoch <= candle.epoch - frame) start += 1;
        while (highs.length && sorted[highs[highs.length - 1]].high <= candle.high) highs.pop();
        highs.push(i);
        while (lows.length && sorted[lows[lows.length - 1]].low >= candle.low) lows.pop();
        lows.push(i);
        while (highs[0] < start) highs.shift();
        while (lows[0] < start) lows.shift();
        if (candle.epoch - frame + step < first_epoch) return;
        result.push({
            time: candle.epoch,
            open: sorted[start].open,
            high: sorted[highs[0]].high,
            low: sorted[lows[0]].low,
            close: candle.close,
        });
    });
    return result;
};

const bodyOf = (c: TFrameCandle) => Math.abs(c.close - c.open);
const rangeOf = (c: TFrameCandle) => c.high - c.low;
const isUp = (c: TFrameCandle) => c.close > c.open;
const isDown = (c: TFrameCandle) => c.close < c.open;

/**
 * The strongest candlestick pattern made by `now` with the candle before it (`prev`) and the one before that
 * (`prev2`), or null for none. Two- and three-candle reversals score ±1, a hammer or shooting star ±0.7, three
 * candles closing higher (lower) in a row ±0.6, a candle that is nearly all body ±0.5; a doji is 0.
 */
export const detectCandlePattern = (
    now: TFrameCandle,
    prev?: TFrameCandle,
    prev2?: TFrameCandle
): TCandlePattern | null => {
    const range = rangeOf(now);
    if (!(range > 0)) return null;
    const body = bodyOf(now);
    const upper = now.high - Math.max(now.open, now.close);
    const lower = Math.min(now.open, now.close) - now.low;
    const found: TCandlePattern[] = [];
    const add = (key: TCandlePatternKey, score: number) => found.push({ key, score });

    if (prev2 && prev) {
        const small_middle = bodyOf(prev) <= 0.3 * rangeOf(prev);
        const middle_of_first = (prev2.open + prev2.close) / 2;
        if (isDown(prev2) && small_middle && isUp(now) && now.close > middle_of_first) add('morning_star', 1);
        if (isUp(prev2) && small_middle && isDown(now) && now.close < middle_of_first) add('evening_star', -1);
        if (isUp(prev2) && isUp(prev) && isUp(now) && prev.close > prev2.close && now.close > prev.close)
            add('three_soldiers', 0.6);
        if (isDown(prev2) && isDown(prev) && isDown(now) && prev.close < prev2.close && now.close < prev.close)
            add('three_crows', -0.6);
    }
    if (prev) {
        if (isDown(prev) && isUp(now) && now.close >= prev.open && now.open <= prev.close) add('bullish_engulfing', 1);
        if (isUp(prev) && isDown(now) && now.close <= prev.open && now.open >= prev.close) add('bearish_engulfing', -1);
        if (isDown(prev) && lower >= 2 * body && upper <= body) add('hammer', 0.7);
        if (isUp(prev) && upper >= 2 * body && lower <= body) add('shooting_star', -0.7);
    }
    if (body >= 0.9 * range) add(isUp(now) ? 'bullish_marubozu' : 'bearish_marubozu', isUp(now) ? 0.5 : -0.5);
    if (body <= 0.1 * range) add('doji', 0);

    // The strongest pull wins; among equals, the first found (the longer pattern).
    return found.reduce<TCandlePattern | null>(
        (best, p) => (!best || Math.abs(p.score) > Math.abs(best.score) ? p : best),
        null
    );
};

/**
 * The two lines at every chart candle (oldest first), each an EMA of `period` frame candles started from the plain
 * average of the first `period`.
 *
 * Plain: the inputs are the frame candle's open and close.
 * HOLC: the inputs are the frame candle as a Heikin-Ashi candle (close = mean of open, high, low and close; open =
 * the midpoint of the Heikin-Ashi open and close one frame earlier, or of its own open and close if that one isn't
 * there), with the close input pushed by the candlestick pattern of the frame candles one and two frames earlier.
 */
export const dojiAverages = (
    candles: TCandle[],
    frame: number,
    period = DOJI_AVERAGE_PERIOD,
    mode: TDojiLineMode = 'plain'
): TDojiAveragePoint[] => {
    if (period < 1) return [];
    const frames = frameCandles(candles, frame);
    const by_time = new Map(frames.map(c => [c.time, c]));
    const heikin_ashi = new Map<number, { open: number; close: number }>();
    const k = 2 / (period + 1);
    const result: TDojiAveragePoint[] = [];
    let count = 0;
    let open = 0;
    let close = 0;

    frames.forEach(candle => {
        let open_in = candle.open;
        let close_in = candle.close;
        let pattern: TCandlePattern | undefined;
        if (mode === 'holc') {
            const ha_close = (candle.open + candle.high + candle.low + candle.close) / 4;
            const before = heikin_ashi.get(candle.time - frame);
            const ha_open = before ? (before.open + before.close) / 2 : (candle.open + candle.close) / 2;
            heikin_ashi.set(candle.time, { open: ha_open, close: ha_close });
            pattern =
                detectCandlePattern(candle, by_time.get(candle.time - frame), by_time.get(candle.time - 2 * frame)) ??
                undefined;
            open_in = ha_open;
            close_in = ha_close + (pattern?.score ?? 0) * DOJI_PATTERN_WEIGHT * rangeOf(candle);
        }
        count += 1;
        if (count <= period) {
            open += open_in;
            close += close_in;
            if (count < period) return;
            open /= period;
            close /= period;
        } else {
            open += k * (open_in - open);
            close += k * (close_in - close);
        }
        result.push(pattern ? { time: candle.time, open, close, pattern } : { time: candle.time, open, close });
    });
    return result;
};

/**
 * Where the close line crossed the open line, on finished candles only (the chart's newest candle is still forming),
 * each scored by the first finished close at least one frame later: a Rise wins if it is higher than the cross
 * candle's close, a Fall if it is lower. An unchanged price counts as lost.
 */
export const findDojiCrosses = (candles: TCandle[], averages: TDojiAveragePoint[], frame: number): TDojiCross[] => {
    if (candles.length < 2 || !averages.length) return [];
    const sorted = byTime(candles);
    const finished = sorted.slice(0, -1);
    const close_at = new Map(finished.map(c => [c.epoch, c.close]));
    // The first finished candle at or after `time` (binary search: the history is sorted).
    const firstFrom = (time: number) => {
        let lo = 0;
        let hi = finished.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (finished[mid].epoch < time) lo = mid + 1;
            else hi = mid;
        }
        return finished[lo];
    };

    const result: TDojiCross[] = [];
    let side = 0;
    averages.forEach(point => {
        const price = close_at.get(point.time);
        if (price === undefined) return;
        const now = averageSide(point);
        // Lines touching (a perfect doji) neither crosses nor resets: the cross is when they part on the other side.
        if (now === 0) return;
        if (side !== 0 && now !== side) {
            const direction: TDojiCrossDirection = now > 0 ? 'rise' : 'fall';
            const exit = firstFrom(point.time + frame);
            const cross: TDojiCross = { time: point.time, direction, price, outcome: 'open' };
            if (point.pattern && point.pattern.score * now > 0) cross.pattern = point.pattern;
            if (exit) {
                const won = direction === 'rise' ? exit.close > price : exit.close < price;
                cross.outcome = won ? 'won' : 'lost';
                cross.outcome_time = exit.epoch;
            }
            result.push(cross);
        }
        side = now;
    });
    return result;
};

export const tallyDojiCrosses = (crosses: TDojiCross[]): TDojiCrossStats => {
    const stats: TDojiCrossStats = { rise: { won: 0, lost: 0, open: 0 }, fall: { won: 0, lost: 0, open: 0 } };
    crosses.forEach(c => {
        stats[c.direction][c.outcome] += 1;
    });
    return stats;
};

export type TDojiFrameRead = {
    /** The frame (seconds), or DOJI_ALL_FRAMES for the frames' lines averaged. */
    frame: number;
    /** How long after a cross it is scored: the frame itself, or the middle frame of those averaged. */
    horizon: number;
    averages: TDojiAveragePoint[];
    crosses: TDojiCross[];
    /** Where the close line is now: 1 above the open line, -1 below, 0 touching, null before the lines start. */
    side: 1 | -1 | 0 | null;
    /** The pattern on the newest frame candle (HOLC lines), and that frame; for "Avg", the strongest frame's. */
    pattern: TCandlePattern | null;
    pattern_frame?: number;
};

/** One frame's lines, crosses and current side. */
export const readDojiFrame = (
    candles: TCandle[],
    frame: number,
    period = DOJI_AVERAGE_PERIOD,
    mode: TDojiLineMode = 'plain'
): TDojiFrameRead => {
    const averages = dojiAverages(candles, frame, period, mode);
    const latest = averages[averages.length - 1];
    return {
        frame,
        horizon: frame,
        averages,
        crosses: findDojiCrosses(candles, averages, frame),
        side: latest ? averageSide(latest) : null,
        pattern: latest?.pattern ?? null,
        pattern_frame: latest?.pattern ? frame : undefined,
    };
};

/** The "Avg" choice: every frame's lines averaged into one pair. */
export const DOJI_ALL_FRAMES = 0;

/** The middle of the frames (15 minutes of 5m, 10m, 15m, 30m and 1h; the shorter one of two in the middle). */
export const middleFrame = (frames: number[]) => {
    const sorted = [...frames].sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};

/**
 * The frames' lines averaged: at each chart candle where every frame has its lines, the mean of their open lines
 * and the mean of their close lines. The gap between the two is the frames' average body, so they cross where the
 * frames' candles average out to a doji. A frame without lines yet (the 1 hour needs 67 minutes of a 1-minute chart) holds the
 * averaged lines back until it has them, so they don't jump when it joins.
 */
export const combineDojiAverages = (lines: TDojiAveragePoint[][]): TDojiAveragePoint[] => {
    if (!lines.length || lines.some(points => !points.length)) return [];
    const by_time = lines.map(points => new Map(points.map(point => [point.time, point])));
    const shortest = lines.reduce((a, b) => (b.length < a.length ? b : a));
    const result: TDojiAveragePoint[] = [];
    shortest.forEach(({ time }) => {
        const points = by_time.map(map => map.get(time));
        if (points.some(point => !point)) return;
        let open = 0;
        let close = 0;
        points.forEach(point => {
            open += (point as TDojiAveragePoint).open;
            close += (point as TDojiAveragePoint).close;
        });
        result.push({ time, open: open / points.length, close: close / points.length });
    });
    return result;
};

/** The frames' lines averaged, with their crosses (scored one middle frame on) and where the close line is. */
export const readDojiAllFrames = (candles: TCandle[], reads: TDojiFrameRead[]): TDojiFrameRead => {
    const horizon = middleFrame(reads.map(read => read.frame));
    const averages = combineDojiAverages(reads.map(read => read.averages));
    const latest = averages[averages.length - 1];
    // The strongest pattern on any frame's newest candle (the longer frame among equals).
    const strongest = reads.reduce<TDojiFrameRead | null>(
        (best, read) =>
            read.pattern && (!best?.pattern || Math.abs(read.pattern.score) >= Math.abs(best.pattern.score))
                ? read
                : best,
        null
    );
    return {
        frame: DOJI_ALL_FRAMES,
        horizon,
        averages,
        crosses: findDojiCrosses(candles, averages, horizon),
        side: latest ? averageSide(latest) : null,
        pattern: strongest?.pattern ?? null,
        pattern_frame: strongest?.frame,
    };
};

/** "5m–1h": the frames an average spans. */
export const frameRangeLabel = (frames: number[]) => {
    if (!frames.length) return '';
    const sorted = [...frames].sort((a, b) => a - b);
    const first = frameLabel(sorted[0]);
    return sorted.length > 1 ? `${first}–${frameLabel(sorted[sorted.length - 1])}` : first;
};
