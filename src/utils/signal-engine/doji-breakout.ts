import { DOJI_FRAME_SECONDS, TDoji } from './doji';
import { TCandle } from './types';

// Doji breakout: after a 30-minute doji, a chart candle that CLOSES beyond one of its wick tips by more than a share
// of the Average True Range (ATR, how far price usually moves in one candle) is a breakout in that direction. A wick
// that only pokes through doesn't count.
//
// A breakout fails if price comes back to the doji's body (its open-to-close band). The target is the same distance
// beyond the breakout close as that failure level is behind it (1:1), and both count when price touches them, from
// the candle after the breakout. So a market with no edge reaches the target about half the time: the score each
// breakout in the loaded history gets shows whether breakouts on this market carry on more often than a coin flip.

export const BREAKOUT_ATR_PERIOD = 14;
/** How far beyond the wick tip a close must be, as a share of the ATR. */
export const BREAKOUT_ATR_SHARE = 0.3;

export type TBreakoutDirection = 'up' | 'down';
export type TBreakoutOutcome = 'hit' | 'failed' | 'open';

export type TDojiBreakout = {
    /** The doji broken out of (its half hour's start). */
    doji_start: number;
    direction: TBreakoutDirection;
    /** The candle that closed beyond the wick tip. */
    time: number;
    price: number;
    /** As far beyond the breakout close as `invalid` is behind it. */
    target: number;
    /** Price back at the doji's body (its top for up, its bottom for down) fails the breakout. */
    invalid: number;
    outcome: TBreakoutOutcome;
    /** The candle that reached the target or failed it. */
    outcome_time?: number;
};

export type TBreakoutTally = { hit: number; failed: number; open: number };
export type TBreakoutStats = Record<TBreakoutDirection, TBreakoutTally>;

/** Wilder's ATR for every candle (oldest first); the first values average the candles available so far. */
export const averageTrueRange = (candles: TCandle[], period = BREAKOUT_ATR_PERIOD): number[] => {
    const result: number[] = [];
    let atr = 0;
    candles.forEach((c, i) => {
        const prev_close = i > 0 ? candles[i - 1].close : c.close;
        const true_range = Math.max(c.high - c.low, Math.abs(c.high - prev_close), Math.abs(c.low - prev_close));
        atr = i < period ? (atr * i + true_range) / (i + 1) : (atr * (period - 1) + true_range) / period;
        result.push(atr);
    });
    return result;
};

/**
 * The first breakout of each doji, scored against the candles after it. A doji is watched from the end of its half
 * hour until the next doji's half hour ends (that one's levels take over). Only finished candles count: the chart's
 * newest candle is still forming.
 */
export const findDojiBreakouts = (
    candles: TCandle[],
    doji: TDoji[],
    atr_share = BREAKOUT_ATR_SHARE,
    atr_period = BREAKOUT_ATR_PERIOD
): TDojiBreakout[] => {
    if (!doji.length || candles.length < 2) return [];
    const sorted = [...candles].sort((a, b) => a.epoch - b.epoch);
    const finished = sorted.slice(0, -1);
    const atr = averageTrueRange(finished, atr_period);
    const result: TDojiBreakout[] = [];

    doji.forEach((d, j) => {
        const watch_from = d.frame_start + DOJI_FRAME_SECONDS;
        const next = doji[j + 1];
        const watch_until = next ? next.frame_start + DOJI_FRAME_SECONDS : Infinity;
        const body_top = Math.max(d.open, d.close);
        const body_bottom = Math.min(d.open, d.close);

        const i = finished.findIndex((c, k) => {
            if (c.epoch < watch_from || c.epoch >= watch_until) return false;
            // The ATR known before this candle closed.
            const margin = atr_share * (k > 0 ? atr[k - 1] : atr[k]);
            return c.close > d.high + margin || c.close < d.low - margin;
        });
        if (i < 0) return;

        const candle = finished[i];
        const direction: TBreakoutDirection = candle.close > d.high ? 'up' : 'down';
        const invalid = direction === 'up' ? body_top : body_bottom;
        const target = candle.close + (candle.close - invalid);
        const breakout: TDojiBreakout = {
            doji_start: d.frame_start,
            direction,
            time: candle.epoch,
            price: candle.close,
            target,
            invalid,
            outcome: 'open',
        };
        for (let k = i + 1; k < finished.length; k++) {
            const c = finished[k];
            const failed = direction === 'up' ? c.low <= invalid : c.high >= invalid;
            const hit = direction === 'up' ? c.high >= target : c.low <= target;
            // A candle that touches both can't say which came first: counted as failed, to keep the score honest.
            if (failed || hit) {
                breakout.outcome = failed ? 'failed' : 'hit';
                breakout.outcome_time = c.epoch;
                break;
            }
        }
        result.push(breakout);
    });
    return result;
};

export const tallyBreakouts = (breakouts: TDojiBreakout[]): TBreakoutStats => {
    const stats: TBreakoutStats = { up: { hit: 0, failed: 0, open: 0 }, down: { hit: 0, failed: 0, open: 0 } };
    breakouts.forEach(b => {
        stats[b.direction][b.outcome] += 1;
    });
    return stats;
};
