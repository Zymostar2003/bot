// Tick candles (every N ticks make one candle) with candle-type and anatomy classification.
// Candles are aligned to the newest tick, so the last candle always ends at the latest tick.

export type TTickCandle = { open: number; high: number; low: number; close: number; start: number; end: number };

export type TCandleType =
    | 'flat'
    | 'doji'
    | 'dragonfly_doji'
    | 'gravestone_doji'
    | 'bull_marubozu'
    | 'bear_marubozu'
    | 'hammer'
    | 'shooting_star'
    | 'bull_engulfing'
    | 'bear_engulfing'
    | 'spinning_top'
    | 'bullish'
    | 'bearish';

export const CANDLE_TYPE_LABELS: Record<TCandleType, string> = {
    flat: 'Flat',
    doji: 'Doji',
    dragonfly_doji: 'Dragonfly doji',
    gravestone_doji: 'Gravestone doji',
    bull_marubozu: 'Bullish marubozu',
    bear_marubozu: 'Bearish marubozu',
    hammer: 'Hammer',
    shooting_star: 'Shooting star',
    bull_engulfing: 'Bullish engulfing',
    bear_engulfing: 'Bearish engulfing',
    spinning_top: 'Spinning top',
    bullish: 'Bullish',
    bearish: 'Bearish',
};

export type TCandleAnatomy = {
    direction: 'up' | 'down' | 'flat';
    body_pct: number; // body as % of the candle's range
    upper_wick_pct: number;
    lower_wick_pct: number;
    range: number;
};

// Candles of `size` ticks over quotes[0, end), newest last; only complete candles.
export function buildTickCandles(quotes: number[], size: number, end = quotes.length): TTickCandle[] {
    const candles: TTickCandle[] = [];
    for (let stop = end; stop - size >= 0; stop -= size) {
        const start = stop - size;
        let high = -Infinity;
        let low = Infinity;
        for (let i = start; i < stop; i++) {
            if (quotes[i] > high) high = quotes[i];
            if (quotes[i] < low) low = quotes[i];
        }
        candles.push({ open: quotes[start], close: quotes[stop - 1], high, low, start, end: stop });
    }
    return candles.reverse();
}

export function candleAnatomy(c: TTickCandle): TCandleAnatomy {
    const range = c.high - c.low;
    const top = Math.max(c.open, c.close);
    const bottom = Math.min(c.open, c.close);
    const pct = (v: number) => (range > 0 ? (v / range) * 100 : 0);
    return {
        direction: c.close > c.open ? 'up' : c.close < c.open ? 'down' : 'flat',
        body_pct: pct(top - bottom),
        upper_wick_pct: pct(c.high - top),
        lower_wick_pct: pct(bottom - c.low),
        range,
    };
}

export function classifyCandle(c: TTickCandle, prev?: TTickCandle): TCandleType {
    const range = c.high - c.low;
    if (range <= 0) return 'flat';
    const body = Math.abs(c.close - c.open);
    const upper = c.high - Math.max(c.open, c.close);
    const lower = Math.min(c.open, c.close) - c.low;
    const is_bull = c.close > c.open;

    if (prev) {
        const prev_bull = prev.close > prev.open;
        const prev_bear = prev.close < prev.open;
        if (is_bull && prev_bear && c.close >= prev.open && c.open <= prev.close) return 'bull_engulfing';
        if (!is_bull && c.close !== c.open && prev_bull && c.open >= prev.close && c.close <= prev.open)
            return 'bear_engulfing';
    }
    if (body / range < 0.1) {
        if (lower > 2 * upper) return 'dragonfly_doji';
        if (upper > 2 * lower) return 'gravestone_doji';
        return 'doji';
    }
    if (body / range > 0.9) return is_bull ? 'bull_marubozu' : 'bear_marubozu';
    if (lower >= 2 * body && upper <= body * 0.5) return 'hammer';
    if (upper >= 2 * body && lower <= body * 0.5) return 'shooting_star';
    if (body / range < 0.35) return 'spinning_top';
    return is_bull ? 'bullish' : 'bearish';
}

export function classifyCandles(candles: TTickCandle[]): TCandleType[] {
    return candles.map((c, i) => classifyCandle(c, candles[i - 1]));
}
