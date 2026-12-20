import { dojiFrames, dojiState } from './doji-frames';
import { TCandle, TGravitonPoint, TPulsePoint } from './types';

// Candle Reader: reads each candle's structure instead of averaging closes, and turns it into a Rise/Fall read
// for the next candle, in four layers.
//
// 1. Features. Every candle becomes a feature vector, measured against the market's own ATR so it means the same
//    on every asset and time frame: body share of the range, upper and lower wick shares, wick asymmetry (a long
//    lower wick is buying absorbed, a long upper one selling), move (close − open) in ATRs, range in ATRs, overlap
//    with the candle before, and whether it closed beyond the previous high or low.
// 2. Patterns, from ratios rather than fixed shapes: engulfing, hammer / shooting star (pin bars), marubozu,
//    inside bar, doji, and climax candles (a range of at least 1.5 ATR with a wick over twice the body, after a
//    run: the move is exhausted).
// 3. Context. The market regime (Kaufman efficiency ratio and how much candles overlap: trending, mixed or choppy),
//    the candle forming on each higher frame (5 m to 1 h, as in the doji table) and Pulse against Graviton.
//    In a choppy market only a reversal candle (pin bar or climax) can give a read; a read against the higher
//    frames needs one too.
// 4. Confidence. Every earlier candle on the chart is read the same way and checked against the candle after it.
//    A read's confidence is how often reads of the same kind (direction and strength) were right on this market
//    and time frame, pulled toward 50% so a few lucky reads can't look certain. It fires only with enough similar
//    reads and a confidence of at least MIN_CONFIDENCE.
//
// On Deriv's volatility indices prices are a random walk: candle shapes carry little or no information about the
// next candle there, and the record will stay near 50%. Most reads are then skipped, which is the honest result.

export type TCandleDir = 'RISE' | 'FALL';
export type TCandleRegime = 'trending' | 'mixed' | 'choppy';
export type TCandlePattern =
    | 'bull_engulfing'
    | 'bear_engulfing'
    | 'hammer'
    | 'shooting_star'
    | 'bull_marubozu'
    | 'bear_marubozu'
    | 'selling_climax'
    | 'buying_climax'
    | 'inside_bar'
    | 'doji';

export type TCandleFeatures = {
    /** Body as a share of the range (0-1). */
    body_share: number;
    upper_share: number;
    lower_share: number;
    /** (lower wick − upper wick) / range: +1 all lower wick (bullish absorption), −1 all upper wick (rejection). */
    wick_bias: number;
    /** (close − open) in ATRs. */
    move_atr: number;
    /** High − low in ATRs. */
    range_atr: number;
    /** How much of this candle's range the previous candle's range covers (0-1). */
    overlap: number;
    /** Closed above the previous high (+1), below the previous low (−1), or inside (0). */
    breakout: -1 | 0 | 1;
};

export type TCandleReadRaw = {
    index: number;
    time: number;
    /** −1 (fall) … +1 (rise): structure of the last three candles plus context. */
    score: number;
    structure: number;
    features: TCandleFeatures;
    patterns: TCandlePattern[];
    regime: TCandleRegime;
    /** Higher frames whose forming candle is rising / falling, of how many. */
    frames: { rise: number; fall: number; total: number };
    /** Pulse above Graviton (bull) or below (bear), when the lines are given. */
    lines: 'bull' | 'bear' | null;
    /** The read's direction, or null when the score is too weak. */
    dir: TCandleDir | null;
    strength: 'normal' | 'strong' | null;
    /** Why a read with a direction doesn't count (choppy, against the higher frames), or ''. */
    filter: string;
};

export type TCandleStats = Record<TCandleDir, Record<'normal' | 'strong', { n: number; hits: number }>>;

export type TCandleRead = TCandleReadRaw & {
    /** How often similar reads were right here (0-1, pulled toward 0.5), or null with no direction. */
    confidence: number | null;
    /** Earlier reads of the same direction and strength on this chart. */
    similar: number;
    fired: boolean;
    /** Why it didn't fire: '' when it fired. */
    reason: string;
};

export type TCandleReport = {
    /** The read of the last candle given (the newest closed one). */
    last: TCandleRead | null;
    /** Every earlier read that passed the filters, and how many were right on the next candle. */
    record: { n: number; hits: number };
    stats: TCandleStats;
};

export type TCandleReaderOptions = {
    /** The chart's candle length in seconds, for the higher-frame context. */
    granularity?: number;
    graviton?: TGravitonPoint[];
    pulse?: TPulsePoint[];
};

export const ATR_PERIOD = 14;
export const WARMUP = 30; // candles before reads are made
export const READ_THRESHOLD = 0.3; // |score| below this: no read
export const STRONG_SCORE = 0.55;
export const MIN_SIMILAR = 30; // earlier reads of the same kind needed before one can fire
export const MIN_CONFIDENCE = 0.56;
const PRIOR_READS = 20; // confidence starts from 50% worth this many reads
const ER_WINDOW = 20;
const OVERLAP_WINDOW = 10;
const SEQUENCE_WEIGHTS = [0.5, 0.3, 0.2]; // newest candle first

const clamp = (v: number, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, v));
const num = (v: number | string) => +v;

/** Wilder's ATR for every candle (the first ones average what there is). */
export const atrSeries = (candles: TCandle[], period = ATR_PERIOD): number[] => {
    const out: number[] = [];
    let atr = 0;
    candles.forEach((c, i) => {
        const high = num(c.high);
        const low = num(c.low);
        const tr = i
            ? Math.max(
                  high - low,
                  Math.abs(high - num(candles[i - 1].close)),
                  Math.abs(low - num(candles[i - 1].close))
              )
            : high - low;
        atr = i < period ? (atr * i + tr) / (i + 1) : (atr * (period - 1) + tr) / period;
        out.push(atr);
    });
    return out;
};

/** Layer 1: the candle as a feature vector. */
export const candleFeatures = (candle: TCandle, prev: TCandle | undefined, atr: number): TCandleFeatures => {
    const open = num(candle.open);
    const close = num(candle.close);
    const high = num(candle.high);
    const low = num(candle.low);
    const range = high - low;
    const body = Math.abs(close - open);
    const upper = high - Math.max(open, close);
    const lower = Math.min(open, close) - low;
    const unit = atr > 0 ? atr : range || 1;
    let overlap = 0;
    let breakout: TCandleFeatures['breakout'] = 0;
    if (prev) {
        const p_high = num(prev.high);
        const p_low = num(prev.low);
        const shared = Math.min(high, p_high) - Math.max(low, p_low);
        overlap = range > 0 ? clamp(shared / range, 0, 1) : 1;
        if (close > p_high) breakout = 1;
        else if (close < p_low) breakout = -1;
    }
    return {
        body_share: range > 0 ? body / range : 0,
        upper_share: range > 0 ? upper / range : 0,
        lower_share: range > 0 ? lower / range : 0,
        wick_bias: range > 0 ? (lower - upper) / range : 0,
        move_atr: (close - open) / unit,
        range_atr: range / unit,
        overlap,
        breakout,
    };
};

const PATTERN_DIR: Record<TCandlePattern, -1 | 0 | 1> = {
    bull_engulfing: 1,
    bear_engulfing: -1,
    hammer: 1,
    shooting_star: -1,
    bull_marubozu: 1,
    bear_marubozu: -1,
    selling_climax: 1,
    buying_climax: -1,
    inside_bar: 0,
    doji: 0,
};

/** Patterns that turn a move around: the only ones that can give a read in a choppy market or against the frames. */
const REVERSALS: TCandlePattern[] = ['hammer', 'shooting_star', 'selling_climax', 'buying_climax'];

/**
 * Layer 2: the patterns of `candle`. `run` is where price went over the few candles before it (in ATRs), which
 * tells a climax (a long wick at the end of a run) from an ordinary wick.
 */
export const candlePatterns = (
    candle: TCandle,
    prev: TCandle | undefined,
    f: TCandleFeatures,
    run: number
): TCandlePattern[] => {
    const out: TCandlePattern[] = [];
    const open = num(candle.open);
    const close = num(candle.close);
    const body = f.body_share;
    const up = close > open;
    const down = close < open;
    if (f.range_atr > 0 && body <= 0.1) out.push('doji');
    if (prev) {
        const p_open = num(prev.open);
        const p_close = num(prev.close);
        const p_body = Math.abs(p_close - p_open);
        const c_body = Math.abs(close - open);
        if (up && p_close < p_open && open <= p_close && close >= p_open && c_body > p_body) out.push('bull_engulfing');
        if (down && p_close > p_open && open >= p_close && close <= p_open && c_body > p_body)
            out.push('bear_engulfing');
        if (num(candle.high) <= num(prev.high) && num(candle.low) >= num(prev.low)) out.push('inside_bar');
    }
    if (body >= 0.8 && f.range_atr >= 0.8) out.push(up ? 'bull_marubozu' : 'bear_marubozu');
    // Pin bars: one wick at least twice the body and 60% of the range, the other small.
    const pin_lower = f.lower_share >= 0.6 && f.lower_share >= 2 * body && f.upper_share <= 0.25;
    const pin_upper = f.upper_share >= 0.6 && f.upper_share >= 2 * body && f.upper_share > 0 && f.lower_share <= 0.25;
    // Climax: a big candle (1.5 ATR or more) whose wick is over twice its body, at the end of a run.
    const big = f.range_atr >= 1.5;
    if (big && f.upper_share > 2 * body && run > 0.5) out.push('buying_climax');
    else if (pin_upper && f.range_atr >= 0.5) out.push('shooting_star');
    if (big && f.lower_share > 2 * body && run < -0.5) out.push('selling_climax');
    else if (pin_lower && f.range_atr >= 0.5) out.push('hammer');
    return out;
};

const PATTERN_WEIGHT: Partial<Record<TCandlePattern, number>> = {
    bull_engulfing: 0.35,
    bear_engulfing: 0.35,
    hammer: 0.35,
    shooting_star: 0.35,
    bull_marubozu: 0.25,
    bear_marubozu: 0.25,
    selling_climax: 0.5,
    buying_climax: 0.5,
};

/** One candle's structure, −1 … +1: its move, its wicks, a breakout and its patterns. Indecision halves it. */
export const structureScore = (f: TCandleFeatures, patterns: TCandlePattern[]) => {
    let s = 0.4 * clamp(f.move_atr / 1.5) + 0.25 * f.wick_bias * clamp(f.range_atr, 0, 1) + 0.15 * f.breakout;
    patterns.forEach(p => {
        s += PATTERN_DIR[p] * (PATTERN_WEIGHT[p] ?? 0);
    });
    if (patterns.includes('doji') || patterns.includes('inside_bar')) s *= 0.5;
    return clamp(s);
};

/** Kaufman efficiency ratio of the closes ending at `end`: 1 straight, 0 nowhere. */
const efficiency = (candles: TCandle[], end: number, window = ER_WINDOW) => {
    if (end < window) return 0;
    let path = 0;
    for (let i = end - window + 1; i <= end; i++) path += Math.abs(num(candles[i].close) - num(candles[i - 1].close));
    return path ? Math.abs(num(candles[end].close) - num(candles[end - window].close)) / path : 0;
};

/** Trending, mixed or choppy, from the efficiency ratio and how much the last candles overlap. */
export const regimeAt = (er: number, overlap: number): TCandleRegime => {
    if (er < 0.2 || overlap > 0.75) return 'choppy';
    if (er >= 0.35 && overlap < 0.6) return 'trending';
    return 'mixed';
};

/** For every candle: how many higher frames' forming candles (up to and including it) are rising and falling. */
export const frameContext = (candles: TCandle[], granularity: number) => {
    const frames = granularity > 0 ? dojiFrames(granularity) : [];
    const state = frames.map(() => ({ start: NaN, open: 0, high: 0, low: 0 }));
    return candles.map(c => {
        let rise = 0;
        let fall = 0;
        frames.forEach((frame, k) => {
            const s = state[k];
            const start = c.epoch - (((c.epoch % frame) + frame) % frame);
            if (start !== s.start) {
                s.start = start;
                s.open = num(c.open);
                s.high = num(c.high);
                s.low = num(c.low);
            } else {
                s.high = Math.max(s.high, num(c.high));
                s.low = Math.min(s.low, num(c.low));
            }
            const st = dojiState({ open: s.open, high: s.high, low: s.low, close: num(c.close) }).state;
            if (st === 'rise') rise++;
            else if (st === 'fall') fall++;
        });
        return { rise, fall, total: frames.length };
    });
};

const lineBiasAt = (time: number, graviton?: Map<number, number>, pulse?: Map<number, number>) => {
    const g = graviton?.get(time);
    const p = pulse?.get(time);
    if (g === undefined || p === undefined || g === p) return null;
    return p > g ? 'bull' : 'bear';
};

/** Layers 1-3 for every candle from WARMUP on: its score, direction and filters, without the confidence. */
export const candleReads = (candles: TCandle[], options: TCandleReaderOptions = {}): TCandleReadRaw[] => {
    if (candles.length <= WARMUP) return [];
    const atr = atrSeries(candles);
    const frames = frameContext(candles, options.granularity ?? 0);
    const g_map = options.graviton && new Map(options.graviton.map(p => [p.time, p.value]));
    const p_map = options.pulse && new Map(options.pulse.map(p => [p.time, p.value]));
    const features = candles.map((c, i) => candleFeatures(c, candles[i - 1], atr[i - 1] ?? atr[i]));
    const patterns = candles.map((c, i) => {
        const back = Math.max(0, i - 4);
        const run = i ? (num(candles[i - 1].close) - num(candles[back].close)) / (atr[i - 1] || 1) : 0;
        return candlePatterns(c, candles[i - 1], features[i], run);
    });
    const structure = candles.map((_, i) => structureScore(features[i], patterns[i]));

    const out: TCandleReadRaw[] = [];
    for (let i = WARMUP; i < candles.length; i++) {
        const sequence = SEQUENCE_WEIGHTS.reduce((s, w, k) => s + w * structure[i - k], 0);
        const ctx = frames[i];
        const frame_bias = ctx.total ? (ctx.rise - ctx.fall) / ctx.total : 0;
        const lines = lineBiasAt(candles[i].epoch, g_map, p_map);
        const line_bias = lines === 'bull' ? 1 : lines === 'bear' ? -1 : 0;
        const score = clamp(sequence + 0.2 * frame_bias + 0.1 * line_bias);

        let overlap = 0;
        for (let k = 0; k < OVERLAP_WINDOW; k++) overlap += features[i - k].overlap;
        const regime = regimeAt(efficiency(candles, i), overlap / OVERLAP_WINDOW);

        const dir: TCandleDir | null = Math.abs(score) >= READ_THRESHOLD ? (score > 0 ? 'RISE' : 'FALL') : null;
        const sign = dir === 'RISE' ? 1 : -1;
        const reversal = patterns[i].some(p => REVERSALS.includes(p) && PATTERN_DIR[p] === sign);
        let filter = '';
        if (dir) {
            if (regime === 'choppy' && !reversal) filter = 'Choppy market';
            else if (ctx.total && sign * frame_bias <= -0.5 && !reversal) filter = 'Against higher frames';
        }
        out.push({
            index: i,
            time: candles[i].epoch,
            score,
            structure: structure[i],
            features: features[i],
            patterns: patterns[i],
            regime,
            frames: ctx,
            lines,
            dir,
            strength: dir ? (Math.abs(score) >= STRONG_SCORE ? 'strong' : 'normal') : null,
            filter,
        });
    }
    return out;
};

const emptyStats = (): TCandleStats => ({
    RISE: { normal: { n: 0, hits: 0 }, strong: { n: 0, hits: 0 } },
    FALL: { normal: { n: 0, hits: 0 }, strong: { n: 0, hits: 0 } },
});

/** Whether a read was right: the next candle closed beyond this one's close its way (a flat close is wrong). */
export const readWasRight = (dir: TCandleDir, close: number, next_close: number) =>
    dir === 'RISE' ? next_close > close : next_close < close;

/** How often similar reads were right, pulled toward 50%. */
export const confidenceOf = ({ n, hits }: { n: number; hits: number }) => (hits + PRIOR_READS / 2) / (n + PRIOR_READS);

/**
 * Layer 4: reads every closed candle given, scores each earlier read that passed the filters against the candle
 * after it, and returns the newest candle's read with its confidence. `candles` must all be closed.
 */
export const readCandles = (candles: TCandle[], options: TCandleReaderOptions = {}): TCandleReport => {
    const reads = candleReads(candles, options);
    const stats = emptyStats();
    const record = { n: 0, hits: 0 };
    reads.slice(0, -1).forEach(r => {
        if (!r.dir || !r.strength || r.filter) return;
        const right = readWasRight(r.dir, num(candles[r.index].close), num(candles[r.index + 1].close));
        const bucket = stats[r.dir][r.strength];
        bucket.n++;
        record.n++;
        if (right) {
            bucket.hits++;
            record.hits++;
        }
    });
    const raw = reads[reads.length - 1];
    if (!raw) return { last: null, record, stats };
    if (!raw.dir || !raw.strength) {
        return {
            last: { ...raw, confidence: null, similar: 0, fired: false, reason: 'No clear read' },
            record,
            stats,
        };
    }
    const bucket = stats[raw.dir][raw.strength];
    const confidence = confidenceOf(bucket);
    let reason = raw.filter;
    if (!reason && bucket.n < MIN_SIMILAR) reason = 'Not enough history';
    else if (!reason && confidence < MIN_CONFIDENCE) reason = 'Low confidence';
    return { last: { ...raw, confidence, similar: bucket.n, fired: !reason, reason }, record, stats };
};

export const PATTERN_LABEL: Record<TCandlePattern, string> = {
    bull_engulfing: 'Bullish engulfing',
    bear_engulfing: 'Bearish engulfing',
    hammer: 'Hammer',
    shooting_star: 'Shooting star',
    bull_marubozu: 'Bullish marubozu',
    bear_marubozu: 'Bearish marubozu',
    selling_climax: 'Selling climax',
    buying_climax: 'Buying climax',
    inside_bar: 'Inside bar',
    doji: 'Doji',
};
