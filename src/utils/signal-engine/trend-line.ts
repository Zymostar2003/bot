import { TCandle } from './types';

// Trend line and outliers.
//
// The straight line that best runs through the closes of the last TREND_PERIOD candles (least squares on the
// candle's place in the run), drawn from the first of those candles to the last. Around it sits a band TREND_BAND
// standard deviations of the closes' distance from the line wide on each side. A candle that closes outside the band
// is an outlier: it moved further from the trend than the run's own spread. It reads past candles only; it doesn't
// say what the next candle will do.

export const TREND_PERIOD = 50;
export const TREND_BAND = 2;
// Fewer candles than this and the fit means little, so nothing is drawn.
const MIN_CANDLES = 10;

export type TTrendPoint = { time: number; value: number };
export type TTrendOutlier = { time: number; above: boolean };
export type TTrendLine = {
    line: TTrendPoint[];
    upper: TTrendPoint[];
    lower: TTrendPoint[];
    outliers: TTrendOutlier[];
    // Price change per candle along the line, and the band's half width.
    slope: number;
    band: number;
};

export const calcTrendLine = (candles: TCandle[], period = TREND_PERIOD, k = TREND_BAND): TTrendLine | null => {
    const run = [...candles].sort((a, b) => a.epoch - b.epoch).slice(-period);
    const n = run.length;
    if (n < MIN_CANDLES) return null;
    const closes = run.map(c => +c.close);
    const mean_x = (n - 1) / 2;
    const mean_y = closes.reduce((sum, y) => sum + y, 0) / n;
    let sxy = 0;
    let sxx = 0;
    closes.forEach((y, x) => {
        sxy += (x - mean_x) * (y - mean_y);
        sxx += (x - mean_x) ** 2;
    });
    const slope = sxx ? sxy / sxx : 0;
    const fit = (x: number) => mean_y + slope * (x - mean_x);
    const residuals = closes.map((y, x) => y - fit(x));
    // n - 2: two numbers (slope and level) were taken from the same closes.
    const sd = Math.sqrt(residuals.reduce((sum, r) => sum + r * r, 0) / (n - 2));
    const band = k * sd;

    const line = run.map((c, x) => ({ time: c.epoch, value: fit(x) }));
    return {
        line,
        upper: line.map(p => ({ time: p.time, value: p.value + band })),
        lower: line.map(p => ({ time: p.time, value: p.value - band })),
        outliers: band
            ? run.flatMap((c, x) => (Math.abs(residuals[x]) > band ? [{ time: c.epoch, above: residuals[x] > 0 }] : []))
            : [],
        slope,
        band,
    };
};
