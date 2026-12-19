import { TCandle } from './types';

// The doji strategy as two moving averages on the Signal Engine chart, on a frame of 5, 10, 15 or 30 minutes or 1 hour,
// or ("Avg") every frame's lines averaged into one pair.
//
// The chart's candles are grouped into candles of the frame (30 minutes: :00-:29 and :30-:59, as Deriv's own). One
// line is the average OPEN of the last 8 of them, the other their average CLOSE; the frame candle still forming counts
// with the latest close. Built that way, the open line steps when a new frame candle opens and the close line jumps
// with every chart candle, so each line is then averaged over the last frame of chart candles (30 on a 1-minute chart):
// a new frame candle eases the lines over one frame instead of stepping them. They lag about half a frame for it.
//
// The gap between the lines is the average body of those candles (close minus open). Where the lines cross that body
// is zero: the averaged candle is a doji. The close line crossing above the open line is a Rise signal, crossing
// below it a Fall signal. Each cross in the loaded history is scored by the close one frame later, so the score
// shows whether crosses on this market do better than a coin flip.

/** The frames the averages can be built on: 5, 10, 15, 30 minutes and 1 hour. */
export const DOJI_FRAMES = [300, 600, 900, 1800, 3600];
export const DOJI_DEFAULT_FRAME = 1800;
/** How many frame candles each average spans, the one still forming included. */
export const DOJI_AVERAGE_PERIOD = 8;

export type TDojiAveragePoint = { time: number; open: number; close: number };
export type TDojiCrossDirection = 'rise' | 'fall';
export type TDojiCrossOutcome = 'won' | 'lost' | 'open';

export type TDojiCross = {
    /** The chart candle on whose close the lines crossed. */
    time: number;
    direction: TDojiCrossDirection;
    /** That candle's close. */
    price: number;
    outcome: TDojiCrossOutcome;
    /** The candle whose close, one half hour on, settled it. */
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

/**
 * The two averages of `frame` candles (in seconds) at every chart candle (oldest first), from the first one with
 * `period` frames behind it. A frame only partly in the history (its first candles missing) is left out: its open
 * would be wrong.
 */
export const dojiAverages = (candles: TCandle[], frame: number, period = DOJI_AVERAGE_PERIOD): TDojiAveragePoint[] => {
    if (!candles.length || frame <= 0 || period < 1) return [];

    const finished: { open: number; close: number }[] = [];
    let current: { start: number; open: number; complete: boolean } | null = null;
    let last_close = 0;
    const result: TDojiAveragePoint[] = [];

    byTime(candles).forEach(candle => {
        const start = candle.epoch - (candle.epoch % frame);
        if (!current || start !== current.start) {
            if (current?.complete) finished.push({ open: current.open, close: last_close });
            current = { start, open: candle.open, complete: candle.epoch === start };
        }
        last_close = candle.close;
        if (!current.complete || finished.length < period - 1) return;

        const window = finished.slice(finished.length - (period - 1));
        const open = window.reduce((sum, f) => sum + f.open, current.open);
        const close = window.reduce((sum, f) => sum + f.close, candle.close);
        result.push({ time: candle.epoch, open: open / period, close: close / period });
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
 * Each line averaged over its last `length` points (oldest first), from the first point with `length` behind it: the
 * smooth lines drawn. Running sums keep it to one pass over the history, which is redone on every tick.
 */
export const smoothDojiAverages = (points: TDojiAveragePoint[], length: number): TDojiAveragePoint[] => {
    if (length <= 1) return points;
    const result: TDojiAveragePoint[] = [];
    let open = 0;
    let close = 0;
    points.forEach((point, i) => {
        open += point.open;
        close += point.close;
        if (i >= length) {
            open -= points[i - length].open;
            close -= points[i - length].close;
        }
        if (i >= length - 1) result.push({ time: point.time, open: open / length, close: close / length });
    });
    return result;
};

/** One frame's smooth lines (each averaged over one frame of chart candles), crosses and current side. */
export const readDojiFrame = (candles: TCandle[], frame: number, period = DOJI_AVERAGE_PERIOD): TDojiFrameRead => {
    const granularity = candleGranularity(candles);
    const length = granularity > 0 ? Math.max(1, Math.round(frame / granularity)) : 1;
    const averages = smoothDojiAverages(dojiAverages(candles, frame, period), length);
    const latest = averages[averages.length - 1];
    return {
        frame,
        horizon: frame,
        averages,
        crosses: findDojiCrosses(candles, averages, frame),
        side: latest ? averageSide(latest) : null,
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
 * frames' candles average out to a doji. A frame without lines yet (the 1 hour needs 8 hours of history) holds the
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
    };
};

/** "5m–1h": the frames an average spans. */
export const frameRangeLabel = (frames: number[]) => {
    if (!frames.length) return '';
    const sorted = [...frames].sort((a, b) => a - b);
    const first = frameLabel(sorted[0]);
    return sorted.length > 1 ? `${first}–${frameLabel(sorted[sorted.length - 1])}` : first;
};
