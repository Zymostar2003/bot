import { TCandle } from './types';

// The doji strategy as two moving averages on the Signal Engine chart, on a frame of 5, 10, 15 or 30 minutes or 1 hour.
//
// The chart's candles are grouped into candles of the frame (30 minutes: :00-:29 and :30-:59, as Deriv's own). One
// line is the average OPEN of the last 8 of them, the other their average CLOSE; the frame candle still forming counts
// with the latest close, so the close line moves with every chart candle and the open line steps when a new one opens.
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
    frame: number;
    averages: TDojiAveragePoint[];
    crosses: TDojiCross[];
    /** Where the close line is now: 1 above the open line, -1 below, 0 touching, null before the lines start. */
    side: 1 | -1 | 0 | null;
};

/** One frame's lines, crosses and current side. */
export const readDojiFrame = (candles: TCandle[], frame: number, period = DOJI_AVERAGE_PERIOD): TDojiFrameRead => {
    const averages = dojiAverages(candles, frame, period);
    const latest = averages[averages.length - 1];
    return {
        frame,
        averages,
        crosses: findDojiCrosses(candles, averages, frame),
        side: latest ? averageSide(latest) : null,
    };
};
