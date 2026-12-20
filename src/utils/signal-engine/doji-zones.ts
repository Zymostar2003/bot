import { canBuildFrame, dojiState } from './doji-frames';
import { TCandle } from './types';

// Higher-frame dojis for the Candle Reader: the 10-minute, 15-minute, 30-minute and 1-hour candles built from the
// chart's candles on the clock (as in the doji table).
//
// - A doji zone. Each frame's last completed candle, when it is a doji, keeps its high and low until price breaks
//   out of it or that frame completes a candle that isn't a doji. The zone is all of them together: from the
//   lowest low to the highest high.
// - Indecision. When MANY_DOJIS or more frames show a doji (a completed one in the zone, or the candle forming
//   now, once it is at least half done) and price is still inside the zone, the market is undecided: the Candle
//   Reader's lines slow down and their crosses wait.
// - A breakout. A chart candle closing above the zone's high is a Rise breakout, below its low a Fall breakout;
//   the dojis it broke are then done. The more frames' dojis it broke, the stronger.

/** The frames whose dojis count: 10 minutes and up. */
export const DOJI_ZONE_FRAMES = [600, 900, 1800, 3600];
/** Frames showing a doji at once for the market to count as undecided. */
export const MANY_DOJIS = 2;

export type TDojiZone = {
    high: number;
    low: number;
    /** The frames (in seconds) whose completed doji is in the zone, shortest first. */
    frames: number[];
};

export type TDojiBreakout = {
    dir: 'RISE' | 'FALL';
    /** The zone edge it closed beyond. */
    level: number;
    /** The frames whose dojis it broke. */
    frames: number[];
};

export type TDojiContext = {
    /** The unbroken completed dojis, or null when there are none. */
    zone: TDojiZone | null;
    /** Frames whose candle forming now is a doji (once at least half done). */
    forming: number[];
    /** Frames showing a doji: in the zone or forming. */
    frames: number[];
    /** MANY_DOJIS or more frames show a doji and price hasn't left the zone. */
    indecision: boolean;
    /** The breakout this candle made, if any. */
    breakout: TDojiBreakout | null;
};

type TFrameState = { start: number; open: number; high: number; low: number; close: number };
type TDoji = { high: number; low: number };

const num = (v: number | string) => +v;

const zoneOf = (dojis: Map<number, TDoji>): TDojiZone | null => {
    if (!dojis.size) return null;
    const frames = [...dojis.keys()].sort((a, b) => a - b);
    return {
        high: Math.max(...frames.map(f => dojis.get(f)!.high)),
        low: Math.min(...frames.map(f => dojis.get(f)!.low)),
        frames,
    };
};

/** The doji context after every chart candle, oldest first. `candles` are the chart's candles of `granularity`. */
export const dojiContext = (candles: TCandle[], granularity: number): TDojiContext[] => {
    const frames = granularity > 0 ? DOJI_ZONE_FRAMES.filter(f => canBuildFrame(granularity, f)) : [];
    const state = new Map<number, TFrameState>();
    const dojis = new Map<number, TDoji>();
    return candles.map(c => {
        const close = num(c.close);
        const forming: number[] = [];
        // Break out of the zone the dojis completed before this candle made.
        let breakout: TDojiBreakout | null = null;
        const before = zoneOf(dojis);
        if (before && close > before.high) breakout = { dir: 'RISE', level: before.high, frames: before.frames };
        else if (before && close < before.low) breakout = { dir: 'FALL', level: before.low, frames: before.frames };
        if (breakout) dojis.clear();

        frames.forEach(frame => {
            const start = c.epoch - (((c.epoch % frame) + frame) % frame);
            let s = state.get(frame);
            if (!s || s.start !== start) {
                s = { start, open: num(c.open), high: num(c.high), low: num(c.low), close };
                state.set(frame, s);
            } else {
                s.high = Math.max(s.high, num(c.high));
                s.low = Math.min(s.low, num(c.low));
                s.close = close;
            }
            const is_doji = dojiState(s).state === 'doji';
            const done = c.epoch + granularity >= start + frame;
            if (done) {
                // The frame candle is complete: a doji joins the zone, anything else ends this frame's old doji.
                if (is_doji) dojis.set(frame, { high: s.high, low: s.low });
                else dojis.delete(frame);
            } else if (is_doji && c.epoch + granularity - start >= frame / 2) {
                forming.push(frame);
            }
        });

        const zone = zoneOf(dojis);
        const showing = [...new Set([...(zone?.frames ?? []), ...forming])].sort((a, b) => a - b);
        const inside = !zone || (close <= zone.high && close >= zone.low);
        return {
            zone,
            forming,
            frames: showing,
            indecision: showing.length >= MANY_DOJIS && inside,
            breakout,
        };
    });
};
