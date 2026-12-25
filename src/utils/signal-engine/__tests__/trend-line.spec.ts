import { calcTrendLine } from '../trend-line';
import { TCandle } from '../types';

const candle = (i: number, close: number): TCandle => ({
    epoch: 1000 + i * 60,
    open: close,
    high: close,
    low: close,
    close,
});

describe('calcTrendLine', () => {
    it('draws nothing with too few candles', () => {
        expect(calcTrendLine([candle(0, 1), candle(1, 2)])).toBeNull();
    });

    it('runs straight through closes on a straight line, with no band and no outliers', () => {
        const candles = Array.from({ length: 30 }, (_, i) => candle(i, 100 + 0.5 * i));
        const trend = calcTrendLine(candles);
        expect(trend?.slope).toBeCloseTo(0.5);
        expect(trend?.band).toBeCloseTo(0);
        expect(trend?.outliers).toEqual([]);
        trend?.line.forEach((p, i) => expect(p.value).toBeCloseTo(100 + 0.5 * i));
    });

    it('is a straight line from the first of the last 50 candles to the last', () => {
        const candles = Array.from({ length: 80 }, (_, i) => candle(i, 100 + Math.sin(i) + 0.2 * i));
        const trend = calcTrendLine(candles);
        expect(trend?.line).toHaveLength(50);
        expect(trend?.line[0].time).toBe(candles[30].epoch);
        expect(trend?.line[49].time).toBe(candles[79].epoch);
        const steps = (trend?.line ?? []).slice(1).map((p, i) => p.value - (trend?.line ?? [])[i].value);
        steps.forEach(step => expect(step).toBeCloseTo(trend?.slope ?? NaN));
        trend?.upper.forEach((p, i) => expect(p.value - (trend?.line ?? [])[i].value).toBeCloseTo(trend?.band ?? NaN));
        trend?.lower.forEach((p, i) => expect((trend?.line ?? [])[i].value - p.value).toBeCloseTo(trend?.band ?? NaN));
    });

    it('marks the candles closing outside the band, above or below', () => {
        const candles = Array.from({ length: 50 }, (_, i) => candle(i, 100 + 0.1 * i + (i % 2 ? 0.05 : -0.05)));
        candles[20] = candle(20, 100 + 0.1 * 20 + 3);
        candles[35] = candle(35, 100 + 0.1 * 35 - 3);
        const trend = calcTrendLine(candles);
        expect(trend?.outliers).toEqual([
            { time: candles[20].epoch, above: true },
            { time: candles[35].epoch, above: false },
        ]);
    });
});
