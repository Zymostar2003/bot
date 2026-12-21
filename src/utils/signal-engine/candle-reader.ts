import { dojiFrames, dojiState } from './doji-frames';
import { dojiContext, TDojiContext } from './doji-zones';
import { TCandle } from './types';
import { rejectionOf, WICK_REACH } from './wick-rejection';

// Candle Reader: two moving averages that read the candles instead of only averaging closes. A cross of the fast
// line over the slow one is a Rise/Fall signal for the next candle.
//
// 1. Features. Every candle becomes a feature vector, measured against the market's own ATR so it means the same
//    on every asset and time frame: body share of the range, upper and lower wick shares, wick asymmetry (a long
//    lower wick is buying absorbed, a long upper one selling), move (close − open) in ATRs, range in ATRs, overlap
//    with the candle before, and whether it closed beyond the previous high or low.
// 2. Patterns, from ratios rather than fixed shapes: engulfing, hammer / shooting star (pin bars), marubozu,
//    inside bar, doji, and climax candles (a range of at least 1.5 ATR with a wick over twice the body, after a
//    run: the move is exhausted). Features and patterns give each candle a structure score, −1 … +1.
// 3. The two lines. Each averages a "read price": the close moved up to half an ATR the way the candle's
//    structure points (a hammer's close counts higher, a shooting star's lower). Each line's speed follows the
//    candle: a clean impulse candle (big body, little overlap) moves it at its fastest period, a doji or an
//    inside bar barely moves it. The fast line runs between 3 and 10 candles, the slow one between 10 and 30;
//    both get a final light smoothing.
//    Wick rejections (utils/signal-engine/wick-rejection.ts: pin bars either way, hammers and dragonfly dojis) pull
//    harder: their read price is the close pushed half the long wick (times its strength) the way price was
//    rejected, and they move the lines at least as fast as their wick's share of the range sets.
// 4. Crosses and context. A cross counts once the lines are 0.1 ATR apart, on a closed candle. It is judged in
//    its context: the market regime (efficiency ratio and candle overlap: trending, mixed or choppy, shown with
//    it) and the candle forming on each higher frame (5 m to 1 h, as in the doji table). When candles pile on
//    top of each other (chop), or the cross goes against the higher frames, only a cross on a reversal candle
//    (pin bar or climax) fires.
// 5. Higher-frame dojis (utils/signal-engine/doji-zones.ts). While two or more of the 10 m, 15 m, 30 m and 1 h
//    frames show a doji and price hasn't left their range, the market is undecided: the lines slow down and their
//    crosses wait. A close beyond the dojis' range is a breakout signal of its own; for BREAKOUT_MEMORY candles
//    after it, while price holds beyond it, crosses its way follow it and crosses against it wait.
// 6. Confidence. Every earlier signal on the chart is checked against the candle after it. A signal's confidence
//    is how often signals of its kind (cross or breakout) the same way were right on this market and time frame,
//    pulled toward 50% so a few lucky ones can't look certain. It fires only with MIN_SIMILAR earlier ones and a
//    confidence of MIN_CONFIDENCE.
//
// On Deriv's volatility indices prices are a random walk: candle shapes carry little or no information about the
// next candle there, and the record stays near 50%. Most crosses are then skipped, which is the honest result.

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
    /** The candle's structure, −1 (bearish) … +1 (bullish). */
    structure: number;
    features: TCandleFeatures;
    patterns: TCandlePattern[];
    regime: TCandleRegime;
    /** Average overlap of the last OVERLAP_WINDOW candles (0-1): near 1, candles sit on top of each other. */
    overlap: number;
    /** Higher frames whose forming candle is rising / falling, of how many. */
    frames: { rise: number; fall: number; total: number };
};

export type TCandleStats = Record<TCandleDir, { n: number; hits: number }>;

export type TCandleLinePoint = { time: number; value: number };

export type TCandleSignalKind = 'cross' | 'breakout';

/**
 * A signal on a closed candle, as it was judged: a cross of the fast line over (RISE) or under (FALL) the slow
 * one, or a close beyond the higher-frame doji zone (utils/signal-engine/doji-zones.ts).
 */
export type TCandleSignal = {
    kind: TCandleSignalKind;
    index: number;
    time: number;
    dir: TCandleDir;
    regime: TCandleRegime;
    patterns: TCandlePattern[];
    /** Breakout: the frames whose dojis it broke. Cross: the frames of the breakout it follows, if any. */
    doji_frames: number[];
    /** How often earlier signals of this kind the same way were right here (0-1, pulled toward 0.5). */
    confidence: number;
    /** Earlier signals of this kind the same way on this chart. */
    similar: number;
    fired: boolean;
    /** Why it didn't fire: '' when it fired. */
    reason: string;
};

export type TCandleReport = {
    /** The read of the newest candle given (its features, patterns and context). */
    last: TCandleReadRaw | null;
    /** Which side the fast line is on now: RISE above the slow line, FALL below. */
    side: TCandleDir | null;
    /** The newest signal, as judged when it happened. */
    signal: TCandleSignal | null;
    /** Every signal on the chart, oldest first, each judged only on the signals before it. */
    signals: TCandleSignal[];
    /** The higher-frame dojis after the newest candle: the zone, the frames showing one, indecision. */
    doji: TDojiContext | null;
    /** Every earlier signal, and how many were right on the next candle. */
    record: { n: number; hits: number };
    stats: Record<TCandleSignalKind, TCandleStats>;
    fast: TCandleLinePoint[];
    slow: TCandleLinePoint[];
};

export type TCandleReaderOptions = {
    /** The chart's candle length in seconds, for the higher-frame context. */
    granularity?: number;
};

export const ATR_PERIOD = 14;
export const WARMUP = 30; // candles before reads are made
export const MIN_SIMILAR: Record<TCandleSignalKind, number> = { cross: 15, breakout: 8 }; // earlier signals needed
export const MIN_CONFIDENCE = 0.56;
const PRIOR_READS = 20; // confidence starts from 50% worth this many signals
const INDECISION_SPEED = 0.4; // the lines' speed while the higher frames are undecided (dojis)
const BREAKOUT_MEMORY = 10; // candles after a doji breakout during which a cross is judged against it
export const FAST_PERIODS = [3, 10] as const; // fastest (clean impulse candle) … slowest (doji)
export const SLOW_PERIODS = [10, 30] as const;
const FINAL_SMOOTHING = 3;
const CROSS_GAP = 0.1; // ATRs between the lines that confirm a cross
const CHOP_OVERLAP = 0.75; // average overlap above which a cross is in chop
const ER_WINDOW = 20;
const OVERLAP_WINDOW = 10;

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

/** Features, patterns and structure of every candle (each measured against the ATR before it). */
export const candleBasics = (candles: TCandle[]) => {
    const atr = atrSeries(candles);
    const features = candles.map((c, i) => candleFeatures(c, candles[i - 1], atr[i - 1] ?? atr[i]));
    const patterns = candles.map((c, i) => {
        const back = Math.max(0, i - 4);
        const run = i ? (num(candles[i - 1].close) - num(candles[back].close)) / (atr[i - 1] || 1) : 0;
        return candlePatterns(c, candles[i - 1], features[i], run);
    });
    const structure = candles.map((_, i) => structureScore(features[i], patterns[i]));
    const rejection = candles.map((c, i) => rejectionOf(c, candles[i - 1], atr[i - 1] ?? atr[i]));
    return { atr, features, patterns, structure, rejection };
};

type TCandleBasics = ReturnType<typeof candleBasics>;

/** Every candle from WARMUP on, read: its features, patterns, structure, regime and higher-frame context. */
export const candleReads = (
    candles: TCandle[],
    options: TCandleReaderOptions = {},
    basics: TCandleBasics = candleBasics(candles)
): TCandleReadRaw[] => {
    if (candles.length <= WARMUP) return [];
    const { features, patterns, structure } = basics;
    const frames = frameContext(candles, options.granularity ?? 0);
    const out: TCandleReadRaw[] = [];
    for (let i = WARMUP; i < candles.length; i++) {
        let total = 0;
        for (let k = 0; k < OVERLAP_WINDOW; k++) total += features[i - k].overlap;
        const overlap = total / OVERLAP_WINDOW;
        out.push({
            index: i,
            time: candles[i].epoch,
            structure: structure[i],
            features: features[i],
            patterns: patterns[i],
            regime: regimeAt(efficiency(candles, i), overlap),
            overlap,
            frames: frames[i],
        });
    }
    return out;
};

/** How cleanly a candle moved, 0 (doji, inside bar, all overlap) … 1 (big body, nothing shared with the last). */
export const candleQuality = (f: TCandleFeatures, patterns: TCandlePattern[]) => {
    if (patterns.includes('inside_bar')) return 0;
    return clamp(0.5 * f.body_share + 0.5 * (1 - f.overlap), 0, 1) * clamp(f.range_atr, 0, 1);
};

const emaOf = (values: number[], period: number) => {
    const k = 2 / (period + 1);
    const out: number[] = [];
    values.forEach((v, i) => out.push(i ? out[i - 1] + k * (v - out[i - 1]) : v));
    return out;
};

/**
 * The fast and slow lines for every candle: adaptive averages of the read price (close moved by the candle's
 * structure, or by its long wick on a pin bar, hammer or dragonfly doji), each candle setting the period between
 * `periods[0]` (clean impulse or strong rejection) and `periods[1]` (doji). While the higher frames are undecided
 * (`doji`, from dojiContext), the lines move at INDECISION_SPEED of that.
 */
export const candleLines = (
    candles: TCandle[],
    basics: TCandleBasics = candleBasics(candles),
    doji: TDojiContext[] = []
) => {
    const { atr, features, patterns, structure, rejection } = basics;
    const read_price = candles.map((c, i) => {
        const hit = rejection[i];
        if (hit) return num(c.close) + hit.dir * WICK_REACH * hit.strength * (num(c.high) - num(c.low));
        return num(c.close) + 0.5 * structure[i] * (atr[i - 1] ?? atr[i]);
    });
    const quality = features.map(
        (f, i) =>
            Math.max(candleQuality(f, patterns[i]), rejection[i]?.strength ?? 0) *
            (doji[i]?.indecision ? INDECISION_SPEED : 1)
    );
    const adaptive = ([fastest, slowest]: readonly [number, number]) => {
        const out: number[] = [];
        read_price.forEach((x, i) => {
            const period = slowest - quality[i] * (slowest - fastest);
            const k = 2 / (period + 1);
            out.push(i ? out[i - 1] + k * (x - out[i - 1]) : x);
        });
        return emaOf(out, FINAL_SMOOTHING);
    };
    return { fast: adaptive(FAST_PERIODS), slow: adaptive(SLOW_PERIODS) };
};

/** Whether a call was right: the next candle closed beyond this one's close its way (a flat close is wrong). */
export const readWasRight = (dir: TCandleDir, close: number, next_close: number) =>
    dir === 'RISE' ? next_close > close : next_close < close;

/** How often similar signals were right, pulled toward 50%. */
export const confidenceOf = ({ n, hits }: { n: number; hits: number }) => (hits + PRIOR_READS / 2) / (n + PRIOR_READS);

const emptyStats = (): TCandleStats => ({ RISE: { n: 0, hits: 0 }, FALL: { n: 0, hits: 0 } });

/**
 * The two lines over the closed candles given, every signal on them (crosses and doji breakouts) judged in its
 * context, and the newest signal with its confidence from the signals before it. `candles` must all be closed.
 */
export const readCandles = (candles: TCandle[], options: TCandleReaderOptions = {}): TCandleReport => {
    const basics = candleBasics(candles);
    const doji = dojiContext(candles, options.granularity ?? 0);
    const { fast, slow } = candleLines(candles, basics, doji);
    const { atr } = basics;
    const to_points = (values: number[]) =>
        values.slice(WARMUP).map((value, k) => ({ time: candles[k + WARMUP].epoch, value }));
    const reads = candleReads(candles, options, basics);
    const stats: Record<TCandleSignalKind, TCandleStats> = { cross: emptyStats(), breakout: emptyStats() };
    const record = { n: 0, hits: 0 };
    let side: TCandleDir | null = null;
    let last_breakout: { dir: TCandleDir; index: number; level: number; frames: number[] } | null = null;
    const signals: TCandleSignal[] = [];

    const judge = (
        kind: TCandleSignalKind,
        read: TCandleReadRaw,
        dir: TCandleDir,
        filter: string,
        frames: number[]
    ) => {
        const i = read.index;
        const bucket = stats[kind][dir];
        const confidence = confidenceOf(bucket);
        let reason = filter;
        if (!reason && bucket.n < MIN_SIMILAR[kind]) reason = 'Not enough history';
        else if (!reason && confidence < MIN_CONFIDENCE) reason = 'Low confidence';
        signals.push({
            kind,
            index: i,
            time: read.time,
            dir,
            regime: read.regime,
            patterns: read.patterns,
            doji_frames: frames,
            confidence,
            similar: bucket.n,
            fired: !reason,
            reason,
        });
        // Score it for the signals after it, once its next candle is in.
        if (i + 1 < candles.length) {
            const right = readWasRight(dir, num(candles[i].close), num(candles[i + 1].close));
            bucket.n++;
            record.n++;
            if (right) {
                bucket.hits++;
                record.hits++;
            }
        }
    };

    reads.forEach(read => {
        const i = read.index;
        const close = num(candles[i].close);
        const ctx = doji[i];

        // A close beyond the higher-frame dojis.
        const breakout = ctx.breakout;
        if (breakout) {
            last_breakout = { ...breakout, index: i };
            judge('breakout', read, breakout.dir, '', breakout.frames);
        }

        const gap = (fast[i] - slow[i]) / (atr[i] || 1);
        const now: TCandleDir | null = gap >= CROSS_GAP ? 'RISE' : gap <= -CROSS_GAP ? 'FALL' : side;
        const crossed = side !== null && now !== side;
        const was_unknown = side === null;
        side = now;
        if (!crossed || was_unknown || !now) return;

        const sign = now === 'RISE' ? 1 : -1;
        const reversal =
            read.patterns.some(p => REVERSALS.includes(p) && PATTERN_DIR[p] === sign) ||
            basics.rejection[i]?.dir === sign;
        const frame_bias = read.frames.total ? (read.frames.rise - read.frames.fall) / read.frames.total : 0;
        // A recent doji breakout still holding: crosses its way follow it, crosses against it wait.
        const recent: { dir: TCandleDir; index: number; level: number; frames: number[] } | null = last_breakout;
        const holding =
            recent !== null &&
            i - recent.index <= BREAKOUT_MEMORY &&
            (recent.dir === 'RISE' ? close > recent.level : close < recent.level);
        let filter = '';
        if (ctx.indecision) filter = 'Higher-frame dojis';
        else if (holding && recent.dir !== now) filter = 'Against the doji breakout';
        // A cross is where the lines turn, so the efficiency ratio is always low there: only candles piled on
        // top of each other count as chop for a cross.
        else if (read.overlap > CHOP_OVERLAP && !reversal) filter = 'Choppy market';
        else if (!holding && read.frames.total && sign * frame_bias <= -0.5 && !reversal)
            filter = 'Against higher frames';
        judge('cross', read, now, filter, holding && recent.dir === now ? recent.frames : []);
    });
    return {
        last: reads[reads.length - 1] ?? null,
        side,
        signal: signals[signals.length - 1] ?? null,
        signals,
        doji: doji[doji.length - 1] ?? null,
        record,
        stats,
        fast: to_points(fast),
        slow: to_points(slow),
    };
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
