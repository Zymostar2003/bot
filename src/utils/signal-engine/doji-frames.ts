import { TCandle } from './types';

// The doji table on the Signal Engine chart: the candle forming now on each time frame of 5, 10, 15 and 30 minutes
// and 1 hour, with its high, open, low and close, and whether it is a doji (a body of at most a tenth of its range),
// a rising candle or a falling one. Each frame candle is built from the chart's candles, on the clock: the 30-minute
// candle runs from :00 or :30, the hour from the top of the hour.

/** The frames the table can show: 5, 10, 15, 30 minutes and 1 hour. */
export const DOJI_FRAMES = [300, 600, 900, 1800, 3600];
/** A candle is a doji when its body is at most this share of its range (high to low). */
export const DOJI_BODY_SHARE = 0.1;

export type TDojiState = 'doji' | 'rise' | 'fall';

export type TDojiFrameCandle = {
    /** The frame, in seconds. */
    frame: number;
    /** When the frame candle opened (on the clock). */
    start: number;
    open: number;
    high: number;
    low: number;
    close: number;
    /** The body as a share of the range (0 for a candle with no range). */
    body_share: number;
    state: TDojiState;
};

/** Whether the chart's candles group exactly into candles of `frame` (a frame shorter than a chart candle can't). */
export const canBuildFrame = (granularity: number, frame: number) =>
    granularity > 0 && frame >= granularity && frame % granularity === 0;

/** The frames the chart's time frame can build (e.g. 15 min, 30 min and 1 hour on a 15-minute chart). */
export const dojiFrames = (granularity: number): number[] => DOJI_FRAMES.filter(f => canBuildFrame(granularity, f));

/** "30m", or "1h" for an hour or more. */
export const frameLabel = (seconds: number) => (seconds % 3600 === 0 ? `${seconds / 3600}h` : `${seconds / 60}m`);

/** Doji, rise or fall: a body of at most DOJI_BODY_SHARE of the range is a doji (and so is a candle with no range). */
export const dojiState = (candle: Pick<TCandle, 'open' | 'high' | 'low' | 'close'>) => {
    const range = candle.high - candle.low;
    const body = Math.abs(candle.close - candle.open);
    const body_share = range > 0 ? body / range : 0;
    const state: TDojiState =
        range <= 0 || body_share <= DOJI_BODY_SHARE ? 'doji' : candle.close > candle.open ? 'rise' : 'fall';
    return { body_share, state };
};

/**
 * The `frame` candle forming now: the chart candles from the start of the frame on the clock that holds the newest
 * chart candle. Null with no candles.
 */
export const frameCandle = (candles: TCandle[], frame: number): TDojiFrameCandle | null => {
    if (!candles.length || frame <= 0) return null;
    const newest = candles.reduce((a, b) => (b.epoch > a.epoch ? b : a));
    const start = newest.epoch - (((newest.epoch % frame) + frame) % frame);
    const inside = candles.filter(c => c.epoch >= start && c.epoch <= newest.epoch).sort((a, b) => a.epoch - b.epoch);
    const candle = {
        open: inside[0].open,
        high: Math.max(...inside.map(c => c.high)),
        low: Math.min(...inside.map(c => c.low)),
        close: inside[inside.length - 1].close,
    };
    return { frame, start, ...candle, ...dojiState(candle) };
};

/** The candle forming now on every frame the chart's time frame can build, shortest first. */
export const dojiFrameCandles = (candles: TCandle[], granularity: number): TDojiFrameCandle[] =>
    dojiFrames(granularity)
        .map(frame => frameCandle(candles, frame))
        .filter((c): c is TDojiFrameCandle => c !== null);
