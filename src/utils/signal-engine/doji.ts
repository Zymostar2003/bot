import { TCandle } from './types';

// Doji on the 30-minute time frame, for the Signal Engine chart.
//
// The chart's own candles (any time frame that divides 30 minutes: 1, 2, 3, 5, 10, 15 or 30 min) are grouped
// into the half hours they fall in (:00-:29 and :30-:59, as Deriv's own 30-minute candles), and each finished
// half hour whose body is tiny next to its range is a doji. For each one the chart marks its opening and closing
// price across the half hour, and the tip of each wick (its high and its low) on the candle where it was reached.

export const DOJI_FRAME_SECONDS = 1800;
/** A candle is a doji when its body (|close - open|) is at most this share of its range (high - low). */
export const DOJI_MAX_BODY_SHARE = 0.1;

export type TDoji = {
    /** Start of the half hour (epoch seconds). */
    frame_start: number;
    /** Chart candles (epoch seconds) the half hour spans, oldest first. */
    candle_times: number[];
    open: number;
    close: number;
    high: number;
    low: number;
    /** Chart candle where the upper wick's tip (the high) was reached. */
    high_time: number;
    /** Chart candle where the lower wick's tip (the low) was reached. */
    low_time: number;
    /** Body as a share of the range (0 = open and close equal). */
    body_share: number;
};

/** Whether the chart's time frame can be grouped into exact 30-minute candles. */
export const canFindDoji = (granularity: number) =>
    granularity > 0 && granularity <= DOJI_FRAME_SECONDS && DOJI_FRAME_SECONDS % granularity === 0;

export const isDoji = (
    candle: Pick<TCandle, 'open' | 'high' | 'low' | 'close'>,
    max_body_share = DOJI_MAX_BODY_SHARE
) => {
    const range = candle.high - candle.low;
    // The tolerance keeps a body of exactly the limit (e.g. 0.2 of 2.0) a doji despite float rounding.
    return range > 0 && Math.abs(candle.close - candle.open) <= range * max_body_share * (1 + 1e-9);
};

/**
 * The 30-minute doji in `candles` (the chart's candles, oldest first; the newest one is still forming).
 * The half hour still forming, and one only partly in the history (its first candles missing), are left out:
 * its close, or its open, high or low, would be wrong.
 */
export const findDoji = (candles: TCandle[], granularity: number, max_body_share = DOJI_MAX_BODY_SHARE): TDoji[] => {
    if (!canFindDoji(granularity) || !candles.length) return [];
    const latest = candles[candles.length - 1].epoch;
    const latest_frame = latest - (latest % DOJI_FRAME_SECONDS);

    const frames = new Map<number, TCandle[]>();
    candles.forEach(candle => {
        const frame_start = candle.epoch - (candle.epoch % DOJI_FRAME_SECONDS);
        const list = frames.get(frame_start);
        if (list) list.push(candle);
        else frames.set(frame_start, [candle]);
    });

    const result: TDoji[] = [];
    frames.forEach((list, frame_start) => {
        // Still forming: the chart's newest candle is never final, so neither is its half hour.
        if (frame_start >= latest_frame) return;
        // Starts before the history does: the real open is unknown.
        if (list[0].epoch !== frame_start) return;
        const sorted = [...list].sort((a, b) => a.epoch - b.epoch);
        let high_candle = sorted[0];
        let low_candle = sorted[0];
        sorted.forEach(c => {
            if (c.high > high_candle.high) high_candle = c;
            if (c.low < low_candle.low) low_candle = c;
        });
        const frame = {
            open: sorted[0].open,
            close: sorted[sorted.length - 1].close,
            high: high_candle.high,
            low: low_candle.low,
        };
        if (!isDoji(frame, max_body_share)) return;
        result.push({
            frame_start,
            candle_times: sorted.map(c => c.epoch),
            ...frame,
            high_time: high_candle.epoch,
            low_time: low_candle.epoch,
            body_share: Math.abs(frame.close - frame.open) / (frame.high - frame.low),
        });
    });
    return result.sort((a, b) => a.frame_start - b.frame_start);
};

export type TDojiLevelPoint = { time: number; value: number };

export type TDojiLines = {
    open: TDojiLevelPoint[];
    close: TDojiLevelPoint[];
    high: TDojiLevelPoint[];
    low: TDojiLevelPoint[];
};

/**
 * The newest doji's levels carried forward to the current candle (`now`): the open from where the half hour opened,
 * the close from its last candle, and each wick tip from the candle that reached it. A level that starts on the
 * current candle is a single point.
 */
export const latestDojiLines = (doji: TDoji[], now: number): TDojiLines | null => {
    const latest = doji[doji.length - 1];
    if (!latest) return null;
    const line = (from: number, value: number): TDojiLevelPoint[] =>
        now > from
            ? [
                  { time: from, value },
                  { time: now, value },
              ]
            : [{ time: from, value }];
    return {
        open: line(latest.candle_times[0], latest.open),
        close: line(latest.candle_times[latest.candle_times.length - 1], latest.close),
        high: line(latest.high_time, latest.high),
        low: line(latest.low_time, latest.low),
    };
};
