import { atrSeries } from './candle-reader';
import { TCandle } from './types';

// The Doji line on the Signal Engine chart: one smooth line built from three wick-rejection candles only.
//
// 1. Each candle is checked for three shapes, all a small body with one long wick that price was pushed back from:
//    - dragonfly doji: almost no body, a long lower wick, no upper wick (bullish);
//    - pin bar: a wick of at least two thirds of the range whose tip pokes past the candle before (either way);
//    - hammer: a small body at the top, a lower wick at least twice the body (bullish).
//    Candles too small to matter (under MIN_RANGE_ATR of the average range) are skipped.
// 2. The line follows the closes slowly (an average over LINE_PERIOD candles). On a rejection candle it takes a big
//    step toward a price pushed past the close by half the wick, up for a long lower wick, down for a long upper one,
//    so it bends toward the side the market rejected from. A last light smoothing keeps it from kinking.

export type TRejectionPattern = 'dragonfly' | 'pin_bar' | 'hammer';

export type TRejection = {
    pattern: TRejectionPattern;
    /** 1: a long lower wick (buyers pushed price back up). -1: a long upper wick (sellers pushed it down). */
    dir: 1 | -1;
    /** The long wick as a share of the candle's range, 0.55 to 1. */
    strength: number;
};

export type TDojiLinePoint = { time: number; value: number };

/** Candles shorter than this share of the average range are noise, whatever their shape. */
export const MIN_RANGE_ATR = 0.3;
/** How many candles the line averages over between rejections. */
export const LINE_PERIOD = 20;
/** How far the line moves toward a full-strength rejection candle's price in one step. */
export const REJECTION_PULL = 0.5;
/** The share of the long wick added past the close on a rejection candle. */
export const WICK_REACH = 0.5;
/** The line starts once the average range has this many candles behind it. */
export const DOJI_LINE_WARMUP = 14;
const FINAL_SMOOTHING = 3;

/** Which of the three rejection shapes the candle is, if any. `prev` is the candle before it; `atr` its average range. */
export const rejectionOf = (candle: TCandle, prev: TCandle | undefined, atr: number): TRejection | null => {
    // Deriv can send prices as strings.
    const [open, high, low, close] = [+candle.open, +candle.high, +candle.low, +candle.close];
    const range = high - low;
    if (!(range > 0) || (atr > 0 && range < MIN_RANGE_ATR * atr)) return null;
    const body = Math.abs(close - open) / range;
    const upper = (high - Math.max(open, close)) / range;
    const lower = (Math.min(open, close) - low) / range;

    if (body <= 0.1 && lower >= 0.7 && upper <= 0.1) return { pattern: 'dragonfly', dir: 1, strength: lower };
    if (prev && body <= 1 / 3) {
        if (lower >= 2 / 3 && upper <= 0.2 && low < +prev.low) return { pattern: 'pin_bar', dir: 1, strength: lower };
        if (upper >= 2 / 3 && lower <= 0.2 && high > +prev.high) return { pattern: 'pin_bar', dir: -1, strength: upper };
    }
    if (body <= 0.35 && lower >= 0.55 && lower >= 2 * body && upper <= 0.15)
        return { pattern: 'hammer', dir: 1, strength: lower };
    return null;
};

/** The rejection (or null) for every candle, oldest first. */
export const rejections = (candles: TCandle[]): (TRejection | null)[] => {
    const atr = atrSeries(candles);
    return candles.map((candle, i) => rejectionOf(candle, candles[i - 1], atr[i]));
};

/** The Doji line, one point per candle once DOJI_LINE_WARMUP candles have passed. */
export const dojiLine = (candles: TCandle[]): TDojiLinePoint[] => {
    if (candles.length <= DOJI_LINE_WARMUP) return [];
    const found = rejections(candles);
    const base = 2 / (LINE_PERIOD + 1);
    const smooth = 2 / (FINAL_SMOOTHING + 1);
    let line = +candles[0].close;
    let shown = line;
    const out: TDojiLinePoint[] = [];
    candles.forEach((candle, i) => {
        const hit = found[i];
        let target = +candle.close;
        let alpha = base;
        if (hit) {
            const range = candle.high - candle.low;
            target += hit.dir * WICK_REACH * hit.strength * range;
            alpha = Math.max(base, REJECTION_PULL * hit.strength);
        }
        line += alpha * (target - line);
        shown = i ? shown + smooth * (line - shown) : line;
        if (i >= DOJI_LINE_WARMUP) out.push({ time: candle.epoch, value: shown });
    });
    return out;
};
