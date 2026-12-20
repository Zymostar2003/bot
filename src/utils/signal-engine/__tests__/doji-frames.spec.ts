import {
    canBuildFrame,
    DOJI_FRAMES,
    dojiFrameCandles,
    dojiFrames,
    dojiState,
    frameCandle,
    frameLabel,
} from '../doji-frames';
import { TCandle } from '../types';

const HOUR = 3600;
const T0 = 1_700_000_000 - (1_700_000_000 % HOUR);

const at = (epoch: number, open: number, high: number, low: number, close: number): TCandle => ({
    epoch,
    open,
    high,
    low,
    close,
});

describe('doji frames', () => {
    it('offers the frames the chart candles group into exactly', () => {
        expect(DOJI_FRAMES.map(frameLabel)).toEqual(['5m', '10m', '15m', '30m', '1h']);
        expect(dojiFrames(60)).toEqual([300, 600, 900, 1800, 3600]);
        expect(dojiFrames(120)).toEqual([600, 1800, 3600]);
        expect(dojiFrames(900)).toEqual([900, 1800, 3600]);
        expect(dojiFrames(3600)).toEqual([3600]);
        expect(dojiFrames(14400)).toEqual([]);
        expect(dojiFrames(0)).toEqual([]);
        expect(canBuildFrame(600, 300)).toBe(false);
    });

    it('calls a body of at most a tenth of the range a doji, else a rise or a fall', () => {
        expect(dojiState({ open: 10, high: 15, low: 5, close: 11 })).toEqual({ body_share: 0.1, state: 'doji' });
        expect(dojiState({ open: 10, high: 15, low: 5, close: 12 })).toEqual({ body_share: 0.2, state: 'rise' });
        expect(dojiState({ open: 10, high: 15, low: 5, close: 7 })).toEqual({ body_share: 0.3, state: 'fall' });
        expect(dojiState({ open: 10, high: 10, low: 10, close: 10 })).toEqual({ body_share: 0, state: 'doji' });
    });

    it('builds the candle forming now on the clock: first open, highest high, lowest low, last close', () => {
        // One-minute candles from 0:50 to 1:07 past T0: the 5m candle is 1:05–1:07, the 15m 1:00–1:07, the hour
        // T0+1h onwards, and the 30m 1:00–1:07.
        const candles: TCandle[] = [];
        for (let m = 50; m <= 67; m++)
            candles.push(at(T0 + m * 60, 100 + m, 100 + m + 5, 100 + m - 3 - (m % 4), 101 + m));
        const shuffled = [...candles].reverse();
        const five = frameCandle(shuffled, 300);
        expect(five).toMatchObject({ frame: 300, start: T0 + 65 * 60, open: 165, close: 168 });
        expect(five?.high).toBe(172);
        expect(five?.low).toBe(Math.min(...candles.slice(-3).map(c => c.low)));
        const fifteen = frameCandle(shuffled, 900);
        expect(fifteen).toMatchObject({ start: T0 + 60 * 60, open: 160, high: 172, close: 168 });
        expect(frameCandle(candles, 3600)?.start).toBe(T0 + HOUR);
        expect(frameCandle([], 300)).toBeNull();
    });

    it('reads every frame the chart can build, shortest first', () => {
        const candles = [at(T0, 10, 15, 5, 10.5), at(T0 + 60, 10.5, 12, 9, 12)];
        const read = dojiFrameCandles(candles, 60);
        expect(read.map(c => c.frame)).toEqual(DOJI_FRAMES);
        read.forEach(c => expect(c).toMatchObject({ open: 10, high: 15, low: 5, close: 12, state: 'rise' }));
        expect(dojiFrameCandles(candles, 0)).toEqual([]);
    });
});
