import { TCandle } from './types';

// Two candle lines that confirm Graviton × Pulse crosses.
//
// Pin bar / doji rejection line.
//
// Every candle has a "rejection price" read from its high, open, low and close: where the market pushed and got
// pushed back. A long lower wick (hammer, dragonfly doji) puts it near the low, a long upper wick (shooting star,
// gravestone doji) near the high, and a doji with even wicks at the middle of its body. Each candle counts by how
// much of its range is wick rather than body, so strong pin bars and dojis steer the line and plain full-bodied
// candles barely move it. The line is the weighted average of those prices over the last PERIOD candles.
//
// Open line (its opposite: the open side of the candle, the old doji indicator's OPEN AVG 30m). At every chart candle
// the frame candle is the one ending there: the last OPEN_FRAME (30 minutes) of chart candles. The line is an EMA of
// OPEN_PERIOD (8) of those frame candles' opens, so it runs behind the price, where the market was a frame ago. Price
// above it means the market is higher than half an hour ago, below it lower.
//
// Each line confirms Graviton × Pulse the same way: a cross up counts only with price above the line, a cross down
// only with price below it.

export type TCandleLinePoint = { time: number; value: number };
export type TRejectionPoint = TCandleLinePoint;
export type TCandlePart = { price: number; weight: number };
export type TRejection = TCandlePart;

export const REJECTION_PERIOD = 20;
export const OPEN_FRAME = 1800; // seconds: the frame candle whose open the open line averages (30 minutes)
export const OPEN_PERIOD = 8; // frame candles in the open line's EMA
// Even a candle with no wicks counts a little, so the line never stops on a run of full-bodied candles.
const MIN_WEIGHT = 0.05;

export const rejectionOf = (candle: TCandle): TRejection => {
    const { open, high, low, close } = candle;
    const range = high - low;
    if (!(range > 0)) return { price: close, weight: MIN_WEIGHT };
    const body_top = Math.max(open, close);
    const body_bottom = Math.min(open, close);
    const body = body_top - body_bottom;
    const upper = high - body_top;
    const lower = body_bottom - low;
    // Each part of the candle pulls the price toward itself by its share of the range.
    const price = (lower * low + upper * high + body * ((body_top + body_bottom) / 2)) / range;
    return { price, weight: Math.max(MIN_WEIGHT, (upper + lower) / range) };
};

// Weighted moving average of each candle's price, over the last `period` candles.
const weightedLine = (candles: TCandle[], partOf: (c: TCandle) => TCandlePart, period: number) => {
    const size = Math.max(1, Math.floor(period));
    const parts = candles.map(partOf);
    const points: TCandleLinePoint[] = [];
    let sum_wp = 0;
    let sum_w = 0;
    parts.forEach((part, i) => {
        sum_wp += part.weight * part.price;
        sum_w += part.weight;
        if (i >= size) {
            sum_wp -= parts[i - size].weight * parts[i - size].price;
            sum_w -= parts[i - size].weight;
        }
        if (i >= size - 1 && sum_w > 0) points.push({ time: candles[i].epoch, value: sum_wp / sum_w });
    });
    return points;
};

export const calcRejectionLine = (candles: TCandle[], period = REJECTION_PERIOD) =>
    weightedLine(candles, rejectionOf, period);

/**
 * The open line at every chart candle (oldest first). `granularity` is the chart candle's length in seconds; on a
 * chart of 30 minutes or more the frame candle is the chart candle itself. A frame cut off by the start of the
 * history is left out (its open would be wrong); the EMA starts from the plain average of its first `period` opens.
 */
export const calcOpenLine = (
    candles: TCandle[],
    granularity: number,
    frame = OPEN_FRAME,
    period = OPEN_PERIOD
): TCandleLinePoint[] => {
    if (!candles.length || !(granularity > 0)) return [];
    const size = Math.max(1, Math.floor(period));
    const span = Math.max(frame, granularity);
    const first_epoch = candles[0].epoch;
    const k = 2 / (size + 1);
    const points: TCandleLinePoint[] = [];
    let start = 0; // the first chart candle of the frame candle ending at the current one
    let count = 0;
    let value = 0;
    candles.forEach(candle => {
        while (candles[start].epoch <= candle.epoch - span) start += 1;
        if (candle.epoch - span + granularity < first_epoch) return;
        const frame_open = candles[start].open;
        count += 1;
        if (count <= size) {
            value += frame_open;
            if (count < size) return;
            value /= size;
        } else {
            value += k * (frame_open - value);
        }
        points.push({ time: candle.epoch, value });
    });
    return points;
};

/** A cross up needs price above the line, a cross down price below it. No line yet: nothing to confirm against. */
export const confirmsCross = (dir: 'BUY' | 'SELL', price: number, line_value: number | undefined) => {
    if (line_value === undefined || !Number.isFinite(line_value)) return true;
    return dir === 'BUY' ? price > line_value : price < line_value;
};
