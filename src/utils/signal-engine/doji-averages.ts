import { TCandle } from './types';

// The doji strategy as two moving averages on the Signal Engine chart, on a frame of 5, 10, 15 or 30 minutes or 1 hour,
// or ("Avg") every frame's lines averaged into one pair.
//
// At every chart candle, the frame candle is the one ending there: the last 30 minutes (or 5, 10, 15 minutes or 1 hour)
// of chart candles, with its open, high, low and close. One line is an EMA of 8 of the frame candles' opens, the other
// an EMA of 8 of their closes, so both follow the price like Graviton and Pulse: the close line tracks the price, and
// the open line is where the price was a frame earlier.
//
// The close line is built to be smooth and to carry the candles with long wicks:
//  - Its price is each chart candle's mean of open, high, low and close, so one spiky close moves it less.
//  - Every chart candle in the frame with a long wick (at least as long as its body and 40% of its range) adds its
//    rejection: half a long lower wick pushes the close line up (buyers pushed the price back up), half a long upper
//    wick pushes it down. These add up over the frame, so a frame full of long lower wicks lifts the line.
//  - After its EMA of 8 the close line gets a second, short EMA of 3, which irons out the small steps left.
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

/** How much of each long wick pushes the close line (half). */
export const DOJI_WICK_WEIGHT = 0.5;
/** A wick counts as long when it is at least as long as the body and this share of the candle's range. */
export const DOJI_LONG_WICK_SHARE = 0.4;
/** The close line's second, short EMA that smooths it. */
export const DOJI_CLOSE_SMOOTHING = 3;

export type TDojiAveragePoint = { time: number; open: number; close: number };
/** The chart candles with long wicks in a frame: long lower wicks (pushing up) and long upper wicks (pushing down). */
export type TDojiWicks = { lower: number; upper: number };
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
 * A chart candle's long wicks: how far its long lower wick pushes up (positive) less how far its long upper wick
 * pushes down, and which of the two it has. A wick is long when it is at least as long as the body and
 * DOJI_LONG_WICK_SHARE of the range.
 */
export const longWicks = (candle: TCandle) => {
    const range = candle.high - candle.low;
    const result = { push: 0, lower: false, upper: false };
    if (!(range > 0)) return result;
    const body = Math.abs(candle.close - candle.open);
    const upper = candle.high - Math.max(candle.open, candle.close);
    const lower = Math.min(candle.open, candle.close) - candle.low;
    const min = Math.max(body, DOJI_LONG_WICK_SHARE * range);
    if (lower > 0 && lower >= min) {
        result.push += lower;
        result.lower = true;
    }
    if (upper > 0 && upper >= min) {
        result.push -= upper;
        result.upper = true;
    }
    return result;
};

const ohlc4 = (c: TCandle) => (c.open + c.high + c.low + c.close) / 4;

type TDojiLines = { averages: TDojiAveragePoint[]; wicks: TDojiWicks | null };

/**
 * The two lines at every chart candle (oldest first), and the long wicks in the newest frame. The frame candle at a
 * chart candle is the last `frame` seconds of chart candles. The open line is an EMA of `period` of their opens. The
 * close line is an EMA of `period` of their prices (open, high, low and close averaged) plus DOJI_WICK_WEIGHT of the
 * frame's long wicks, smoothed again by an EMA of `smoothing`. Each EMA starts from the plain average of its first
 * `period` (the short one from its first value). A frame candle cut off by the start of the history is left out:
 * its open would be wrong.
 */
const buildDojiLines = (
    candles: TCandle[],
    frame: number,
    period = DOJI_AVERAGE_PERIOD,
    smoothing = DOJI_CLOSE_SMOOTHING
): TDojiLines => {
    if (!candles.length || frame <= 0 || period < 1) return { averages: [], wicks: null };

    const sorted = byTime(candles);
    const step = candleGranularity(sorted) || frame;
    const first_epoch = sorted[0].epoch;
    const wicks = sorted.map(longWicks);
    const k = 2 / (period + 1);
    const k_smooth = 2 / (Math.max(1, smoothing) + 1);
    const averages: TDojiAveragePoint[] = [];
    let start = 0; // the first chart candle of the frame candle ending at the current one
    let push = 0; // the long wicks' push over that frame
    let lower = 0;
    let upper = 0;
    let count = 0;
    let open = 0;
    let close = 0;
    let smooth_close = 0;

    sorted.forEach((candle, i) => {
        push += wicks[i].push;
        lower += Number(wicks[i].lower);
        upper += Number(wicks[i].upper);
        while (sorted[start].epoch <= candle.epoch - frame) {
            push -= wicks[start].push;
            lower -= Number(wicks[start].lower);
            upper -= Number(wicks[start].upper);
            start += 1;
        }
        if (candle.epoch - frame + step < first_epoch) return;
        const frame_open = sorted[start].open;
        const close_in = ohlc4(candle) + DOJI_WICK_WEIGHT * push;
        count += 1;
        if (count <= period) {
            open += frame_open;
            close += close_in;
            if (count < period) return;
            open /= period;
            close /= period;
            smooth_close = close;
        } else {
            open += k * (frame_open - open);
            close += k * (close_in - close);
            smooth_close += k_smooth * (close - smooth_close);
        }
        averages.push({ time: candle.epoch, open, close: smooth_close });
    });
    return { averages, wicks: averages.length ? { lower, upper } : null };
};

/** The two lines at every chart candle (oldest first): see buildDojiLines. */
export const dojiAverages = (
    candles: TCandle[],
    frame: number,
    period = DOJI_AVERAGE_PERIOD,
    smoothing = DOJI_CLOSE_SMOOTHING
): TDojiAveragePoint[] => buildDojiLines(candles, frame, period, smoothing).averages;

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
    /** The chart candles with long wicks in the newest frame (for "Avg", in the frame its crosses are scored on). */
    wicks: TDojiWicks | null;
};

/** One frame's lines, crosses and current side. */
export const readDojiFrame = (candles: TCandle[], frame: number, period = DOJI_AVERAGE_PERIOD): TDojiFrameRead => {
    const { averages, wicks } = buildDojiLines(candles, frame, period);
    const latest = averages[averages.length - 1];
    return {
        frame,
        horizon: frame,
        averages,
        crosses: findDojiCrosses(candles, averages, frame),
        side: latest ? averageSide(latest) : null,
        wicks,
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
    return {
        frame: DOJI_ALL_FRAMES,
        horizon,
        averages,
        crosses: findDojiCrosses(candles, averages, horizon),
        side: latest ? averageSide(latest) : null,
        wicks: reads.find(read => read.frame === horizon)?.wicks ?? null,
    };
};

/** "5m–1h": the frames an average spans. */
export const frameRangeLabel = (frames: number[]) => {
    if (!frames.length) return '';
    const sorted = [...frames].sort((a, b) => a - b);
    const first = frameLabel(sorted[0]);
    return sorted.length > 1 ? `${first}–${frameLabel(sorted[sorted.length - 1])}` : first;
};
