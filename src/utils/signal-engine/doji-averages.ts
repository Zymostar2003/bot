import { TCandle } from './types';

// The doji strategy as two moving averages on the Signal Engine chart.
//
// The chart's candles are grouped into 30-minute candles (:00-:29 and :30-:59, as Deriv's own). One line is the
// average OPEN of the last 8 of them, the other their average CLOSE; the half hour still forming counts with the
// latest close, so the close line moves with every chart candle and the open line steps when a new half hour opens.
//
// The gap between the lines is the average body of those candles (close minus open). Where the lines cross that body
// is zero: the averaged candle is a doji. The close line crossing above the open line is a Rise signal, crossing
// below it a Fall signal. Each cross in the loaded history is scored by the close one half hour later, so the score
// shows whether crosses on this market do better than a coin flip.

export const DOJI_FRAME_SECONDS = 1800;
/** How many 30-minute candles each average spans, the half hour still forming included. */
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

/**
 * The candle the averages are built from: 30 minutes on chart time frames that divide it (1 to 30 min); on longer
 * time frames, the chart's own candles.
 */
export const dojiFrameSeconds = (granularity: number) =>
    granularity > 0 && granularity <= DOJI_FRAME_SECONDS && DOJI_FRAME_SECONDS % granularity === 0
        ? DOJI_FRAME_SECONDS
        : granularity;

const byTime = (candles: TCandle[]) => [...candles].sort((a, b) => a.epoch - b.epoch);

/**
 * The two averages at every chart candle (oldest first), from the first one with `period` frames behind it. A frame
 * only partly in the history (its first candles missing) is left out: its open would be wrong.
 */
export const dojiAverages = (
    candles: TCandle[],
    granularity: number,
    period = DOJI_AVERAGE_PERIOD
): TDojiAveragePoint[] => {
    const frame = dojiFrameSeconds(granularity);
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
export const findDojiCrosses = (
    candles: TCandle[],
    averages: TDojiAveragePoint[],
    granularity: number
): TDojiCross[] => {
    if (candles.length < 2 || !averages.length) return [];
    const frame = dojiFrameSeconds(granularity);
    const sorted = byTime(candles);
    const finished = sorted.slice(0, -1);
    const close_at = new Map(finished.map(c => [c.epoch, c.close]));

    const result: TDojiCross[] = [];
    let side = 0;
    averages.forEach(point => {
        const price = close_at.get(point.time);
        if (price === undefined) return;
        const gap = point.close - point.open;
        const now = gap > 0 ? 1 : gap < 0 ? -1 : 0;
        // Lines touching (a perfect doji) neither crosses nor resets: the cross is when they part on the other side.
        if (now === 0) return;
        if (side !== 0 && now !== side) {
            const direction: TDojiCrossDirection = now > 0 ? 'rise' : 'fall';
            const exit = finished.find(c => c.epoch >= point.time + frame);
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
