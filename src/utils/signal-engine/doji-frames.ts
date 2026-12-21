import { TCandle } from './types';

// Higher time frames built from the chart's candles, and whether a candle is a doji (a body of at most a tenth of
// its range), a rising candle or a falling one. Used by the Candle Reader's higher-frame context and doji zones.

/** The higher frames: 5, 10, 15, 30 minutes and 1 hour. */
export const DOJI_FRAMES = [300, 600, 900, 1800, 3600];
/** A candle is a doji when its body is at most this share of its range (high to low). */
export const DOJI_BODY_SHARE = 0.1;

export type TDojiState = 'doji' | 'rise' | 'fall';

/** Whether the chart's candles group exactly into candles of `frame` (a frame shorter than a chart candle can't). */
export const canBuildFrame = (granularity: number, frame: number) =>
    granularity > 0 && frame >= granularity && frame % granularity === 0;

/** The frames the chart's time frame can build (e.g. 15 min, 30 min and 1 hour on a 15-minute chart). */
export const dojiFrames = (granularity: number): number[] => DOJI_FRAMES.filter(f => canBuildFrame(granularity, f));

/** Doji, rise or fall: a body of at most DOJI_BODY_SHARE of the range is a doji (and so is a candle with no range). */
export const dojiState = (candle: Pick<TCandle, 'open' | 'high' | 'low' | 'close'>) => {
    const range = candle.high - candle.low;
    const body = Math.abs(candle.close - candle.open);
    const body_share = range > 0 ? body / range : 0;
    const state: TDojiState =
        range <= 0 || body_share <= DOJI_BODY_SHARE ? 'doji' : candle.close > candle.open ? 'rise' : 'fall';
    return { body_share, state };
};
