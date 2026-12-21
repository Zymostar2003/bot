import { TCandle } from './types';

// Wick rejections for the Candle Reader's two lines: three candle shapes that pull the lines harder.
//
// Each is a small body with one long wick that price was pushed back from:
// - dragonfly doji: almost no body, a long lower wick, no upper wick (bullish);
// - pin bar: a wick of at least two thirds of the range whose tip pokes past the candle before (either way);
// - hammer: a small body at the top, a lower wick at least twice the body (bullish).
// Candles too small to matter (under MIN_RANGE_ATR of the average range) are skipped.

export type TRejectionPattern = 'dragonfly' | 'pin_bar' | 'hammer';

export type TRejection = {
    pattern: TRejectionPattern;
    /** 1: a long lower wick (buyers pushed price back up). -1: a long upper wick (sellers pushed it down). */
    dir: 1 | -1;
    /** The long wick as a share of the candle's range, 0.55 to 1. */
    strength: number;
};

/** Candles shorter than this share of the average range are noise, whatever their shape. */
export const MIN_RANGE_ATR = 0.3;
/** The share of the long wick added past the close on a rejection candle (the Candle Reader's read price). */
export const WICK_REACH = 0.5;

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
