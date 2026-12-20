import { dojiContext, MANY_DOJIS } from '../doji-zones';
import { TCandle } from '../types';

const HOUR = 1_700_002_800; // the top of an hour
const candle = (minute: number, open: number, high: number, low: number, close: number): TCandle => ({
    epoch: HOUR + minute * 60,
    open,
    high,
    low,
    close,
});

// Ten 1-minute candles that make a 10-minute doji: open 100, high 103, low 97, close 100.1.
const tenMinuteDoji = (from: number) =>
    Array.from({ length: 10 }, (_, k) => {
        const m = from + k;
        if (k === 0) return candle(m, 100, 103, 99.5, 101);
        if (k === 1) return candle(m, 101, 101.5, 97, 99);
        if (k === 9) return candle(m, 99.5, 100.4, 99.4, 100.1);
        return candle(m, 99.5, 100.5, 99.2, 99.5);
    });

describe('dojiContext', () => {
    it('keeps a completed 10-minute doji as a zone until price closes beyond it', () => {
        const candles = [
            ...tenMinuteDoji(0),
            candle(10, 100.1, 102, 99.8, 101.5), // still inside
            candle(11, 101.5, 103.6, 101.4, 103.5), // closes above 103
        ];
        const ctx = dojiContext(candles, 60);
        expect(ctx[8].zone).toBeNull(); // the 10-minute candle isn't complete yet
        expect(ctx[9].zone).toEqual({ high: 103, low: 97, frames: [600] });
        expect(ctx[10].breakout).toBeNull();
        expect(ctx[11].breakout).toEqual({ dir: 'RISE', level: 103, frames: [600] });
        expect(ctx[11].zone).toBeNull();
    });

    it('reads a close below the zone as a Fall breakout', () => {
        const ctx = dojiContext([...tenMinuteDoji(0), candle(10, 100, 100.2, 96.5, 96.8)], 60);
        expect(ctx[10].breakout).toMatchObject({ dir: 'FALL', level: 97 });
    });

    it('drops a frame’s doji when its next candle completes without one', () => {
        const rising = Array.from({ length: 10 }, (_, k) =>
            candle(10 + k, 100 + k * 0.25, 100.3 + k * 0.25, 99.9 + k * 0.25, 100.25 + k * 0.25)
        );
        const ctx = dojiContext([...tenMinuteDoji(0), ...rising], 60);
        expect(ctx[19].zone).toBeNull();
        expect(ctx.slice(10).every(c => !c.breakout)).toBe(true);
    });

    it('counts the market undecided when several frames show a doji and price is inside', () => {
        // An hour going nowhere: every frame from 10 m to 1 h ends as a doji.
        const flat = Array.from({ length: 60 }, (_, m) => candle(m, 100, 102, 99, m % 2 ? 100.1 : 100));
        const ctx = dojiContext(flat, 60);
        const last = ctx[59];
        expect(last.zone?.frames).toEqual([600, 900, 1800, 3600]);
        expect(last.frames.length).toBeGreaterThanOrEqual(MANY_DOJIS);
        expect(last.indecision).toBe(true);
    });

    it('builds nothing without the chart’s candle length', () => {
        const ctx = dojiContext(tenMinuteDoji(0), 0);
        expect(ctx.every(c => c.zone === null && c.frames.length === 0)).toBe(true);
    });
});
