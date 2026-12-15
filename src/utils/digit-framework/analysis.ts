// Digit-market analysis framework: what the last digits of a synthetic index did, window by window.
//
// Every tick gives one last digit (0-9); everything here comes from how often each digit appeared over rolling
// windows of WINDOWS ticks:
//   - Balance (a snapshot of one window): percentages against the fair baseline (Even/Odd 50/50, Over/Under 50/50
//     at ≥5, Matches 10% / Differs 90% per digit), imbalance, z-score, a balance class, 95% confidence interval,
//     entropy, streaks.
//   - Shift (across time): each short window (20, 50, 100) against the long one, the momentum of that shift
//     (now against MOMENTUM_SPAN ticks ago), gaps since each digit last appeared, and crossover events.
//
// This is descriptive: synthetic indices are RNG-driven, so percentages converge to the baseline as the window
// grows and short-window deviations are mostly noise. Every figure carries its sample size and z-score so a
// signal on few ticks isn't over-trusted. composite.ts turns these features into scores.

export const WINDOWS = [20, 50, 100, 500, 1000, 5000] as const;
export type TWindow = (typeof WINDOWS)[number];
/** The windows compared against the long one for shift. */
export const SHORT_WINDOWS = [20, 50, 100] as const;
/** The short window most scores use. */
export const SHIFT_WINDOW = 100;
/** Momentum: the shift now minus the shift this many ticks ago. */
export const MOMENTUM_SPAN = 10;
/** Over = digit ≥ OVER_THRESHOLD, Under = digit < OVER_THRESHOLD (Deriv's standard Over 4 / Under 5 split). */
export const OVER_THRESHOLD = 5;
export const MAX_ENTROPY = Math.log(10);
/** Long-window entropy below this share of the maximum counts as concentrated (an entropy crossing event). */
export const LOW_ENTROPY_RATIO = 0.99;

const EVEN = [0, 2, 4, 6, 8];
const MID_BAND = [3, 4, 5, 6];

export type TBalanceClass = 'balanced' | 'leaning' | 'strong' | 'extreme';

/** Balanced |z| < 1, Leaning 1-2, Strong 2-3, Extreme ≥ 3. */
export const balanceClass = (z: number): TBalanceClass => {
    const a = Math.abs(z);
    return a < 1 ? 'balanced' : a < 2 ? 'leaning' : a < 3 ? 'strong' : 'extreme';
};

/** z-score of `hits` out of `n` against a fair chance `p` (0-1). */
export const zScore = (hits: number, n: number, p: number) => (n ? (hits - n * p) / Math.sqrt(n * p * (1 - p)) : 0);

/** Half-width (percentage points) of the 95% confidence interval of a share `pct` (%) on `n` ticks. */
export const ci95 = (pct: number, n: number) => {
    const p = pct / 100;
    return n ? 196 * Math.sqrt((p * (1 - p)) / n) : 0;
};

/** Shannon entropy (natural log) of the digit distribution; MAX_ENTROPY ≈ 2.303 when uniform. */
export const entropy = (counts: number[], n: number) =>
    n ? -counts.reduce((h, c) => (c ? h + (c / n) * Math.log(c / n) : h), 0) || 0 : 0;

/** The entropy a fair RNG gives on n ticks on average (small samples look a little concentrated). */
export const expectedEntropy = (n: number) => (n ? MAX_ENTROPY - 9 / (2 * n) : 0);

export type TWindowStats = {
    window: TWindow;
    /** Ticks in the window (fewer than `window` only while the stream is short). */
    n: number;
    counts: number[];
    /** p[d], % per digit. */
    pct: number[];
    even_pct: number;
    odd_pct: number;
    /** even_pct − odd_pct, −100 to 100. */
    even_imbalance: number;
    even_z: number;
    even_class: TBalanceClass;
    even_ci: number;
    over_pct: number;
    under_pct: number;
    over_imbalance: number;
    over_z: number;
    over_class: TBalanceClass;
    over_ci: number;
    /** Threshold sweep: % of digits above b, for b = 0..8 (Deriv's Over 0 … Over 8). */
    over_sweep: number[];
    /** % of digits in the mid band {3,4,5,6} (fair 40%). */
    mid_pct: number;
    match_z: number[];
    entropy: number;
    hot: number;
    cold: number;
};

const sum = (counts: number[], digits: number[]) => digits.reduce((s, d) => s + counts[d], 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Balance of one window: the last `window` digits (or all of them while there are fewer). */
export const windowStats = (digits: number[], window: TWindow): TWindowStats => {
    const slice = digits.slice(-window);
    const n = slice.length;
    const counts = new Array(10).fill(0);
    slice.forEach(d => counts[d]++);
    const pct = counts.map(c => (n ? (c / n) * 100 : 0));
    const even = sum(counts, EVEN);
    const over = counts.slice(OVER_THRESHOLD).reduce((s, c) => s + c, 0);
    const even_pct = n ? (even / n) * 100 : 0;
    const over_pct = n ? (over / n) * 100 : 0;
    const even_z = zScore(even, n, 0.5);
    const over_z = zScore(over, n, (10 - OVER_THRESHOLD) / 10);
    let hot = 0;
    let cold = 0;
    counts.forEach((c, d) => {
        if (c > counts[hot]) hot = d;
        if (c < counts[cold]) cold = d;
    });
    return {
        window,
        n,
        counts,
        pct,
        even_pct,
        odd_pct: n ? 100 - even_pct : 0,
        even_imbalance: n ? 2 * even_pct - 100 : 0,
        even_z,
        even_class: balanceClass(even_z),
        even_ci: ci95(even_pct, n),
        over_pct,
        under_pct: n ? 100 - over_pct : 0,
        over_imbalance: n ? 2 * over_pct - 100 : 0,
        over_z,
        over_class: balanceClass(over_z),
        over_ci: ci95(over_pct, n),
        over_sweep: Array.from({ length: 9 }, (_, b) =>
            n ? (counts.slice(b + 1).reduce((s, c) => s + c, 0) / n) * 100 : 0
        ),
        mid_pct: n ? (sum(counts, MID_BAND) / n) * 100 : 0,
        match_z: counts.map(c => zScore(c, n, 0.1)),
        entropy: entropy(counts, n),
        hot,
        cold,
    };
};

export type TStreak = { side: string; length: number; max: number };

/** The current run of one side and the longest run, over `digits`. */
export const streakOf = (digits: number[], sideOf: (d: number) => string): TStreak => {
    let length = 0;
    let max = 0;
    let side = '';
    digits.forEach(d => {
        const s = sideOf(d);
        length = s === side ? length + 1 : 1;
        side = s;
        max = Math.max(max, length);
    });
    return { side, length, max };
};

/** Ticks since each digit last appeared (the expected gap is 10); `digits.length` if it never did. */
export const gapsOf = (digits: number[]) =>
    Array.from({ length: 10 }, (_, d) => {
        const at = digits.lastIndexOf(d);
        return at < 0 ? digits.length : digits.length - 1 - at;
    });

export type TShift = {
    window: number;
    /** Percentage points, short window − long window. */
    even: number;
    over: number;
    match: number[];
};

export type TCrossEvent = {
    kind: 'even_50' | 'over_50' | 'even_z_sign' | 'over_z_sign' | 'entropy_low' | 'entropy_normal';
    text: string;
};

export type TDigitFeatures = {
    /** Digits seen in all. */
    samples: number;
    /** Every window the stream fills, shortest first (the long window is the last). */
    windows: TWindowStats[];
    long: TWindowStats;
    short: TWindowStats;
    shifts: TShift[];
    /** The SHIFT_WINDOW shift now minus MOMENTUM_SPAN ticks ago (percentage points). */
    momentum: { even: number; over: number; match: number[] };
    parity_streak: TStreak;
    size_streak: TStreak;
    gaps: number[];
    entropy: {
        long: number;
        short: number;
        /** How far below what a fair RNG gives on that many ticks (positive = more concentrated). */
        long_deficit: number;
        short_deficit: number;
        /** short_deficit − long_deficit: positive = the market is tightening (concentrating) lately. */
        trend: number;
    };
    /** Crossovers on this tick, against the tick before. */
    events: TCrossEvent[];
};

const shiftOf = (short: TWindowStats, long: TWindowStats): TShift => ({
    window: short.window,
    even: short.even_pct - long.even_pct,
    over: short.over_pct - long.over_pct,
    match: short.pct.map((p, d) => p - long.pct[d]),
});

// The windows the stream fills (always the shortest, so there is something to read early on).
const filled = (digits: number[]) =>
    WINDOWS.filter((w, i) => i === 0 || digits.length >= w).map(w => windowStats(digits, w));

const crossEvents = (now: TDigitFeatures, before: { long: TWindowStats; short: TWindowStats }): TCrossEvent[] => {
    const out: TCrossEvent[] = [];
    const crossed = (a: number, b: number, line: number) =>
        (a - line) * (b - line) < 0 || (a === line) !== (b === line);
    if (crossed(before.short.even_pct, now.short.even_pct, 50))
        out.push({ kind: 'even_50', text: `Even crossed 50% (last ${now.short.window}: ${r2(now.short.even_pct)}%)` });
    if (crossed(before.short.over_pct, now.short.over_pct, 50))
        out.push({ kind: 'over_50', text: `Over crossed 50% (last ${now.short.window}: ${r2(now.short.over_pct)}%)` });
    if (Math.sign(before.long.even_z) !== Math.sign(now.long.even_z) && now.long.even_z !== 0)
        out.push({ kind: 'even_z_sign', text: `Even z flipped to ${r2(now.long.even_z)} (${now.long.window} ticks)` });
    if (Math.sign(before.long.over_z) !== Math.sign(now.long.over_z) && now.long.over_z !== 0)
        out.push({ kind: 'over_z_sign', text: `Over z flipped to ${r2(now.long.over_z)} (${now.long.window} ticks)` });
    const low = (s: TWindowStats) => s.entropy < LOW_ENTROPY_RATIO * MAX_ENTROPY;
    if (low(now.long) !== low(before.long))
        out.push(
            low(now.long)
                ? {
                      kind: 'entropy_low',
                      text: `Entropy fell below ${LOW_ENTROPY_RATIO * 100}% of max: digits concentrating`,
                  }
                : { kind: 'entropy_normal', text: 'Entropy back near max: digits spreading out' }
        );
    return out;
};

const core = (digits: number[]) => {
    const windows = filled(digits);
    const long = windows[windows.length - 1];
    const short = windows.find(w => w.window === SHIFT_WINDOW && w.n === SHIFT_WINDOW) ?? windows[0];
    return { windows, long, short };
};

// The same long and short windows as `now`, on an earlier stretch of the stream (for momentum and crossovers).
const coreLike = (digits: number[], now: { long: TWindowStats; short: TWindowStats }) => ({
    long: windowStats(digits, now.long.window),
    short: windowStats(digits, now.short.window),
});

/** Every feature of a stream of last digits (oldest first). Null until it has a digit. */
export const analyzeDigits = (digits: number[]): TDigitFeatures | null => {
    if (!digits.length) return null;
    const { windows, long, short } = core(digits);
    const shifts = windows
        .filter(w => (SHORT_WINDOWS as readonly number[]).includes(w.window) && w.window < long.window)
        .map(w => shiftOf(w, long));
    const now_shift = shiftOf(short, long);
    const earlier = digits.length > MOMENTUM_SPAN ? coreLike(digits.slice(0, -MOMENTUM_SPAN), { long, short }) : null;
    const then_shift = earlier ? shiftOf(earlier.short, earlier.long) : now_shift;
    const long_deficit = expectedEntropy(long.n) - long.entropy;
    const short_deficit = expectedEntropy(short.n) - short.entropy;
    const recent = digits.slice(-long.window);
    const features: TDigitFeatures = {
        samples: digits.length,
        windows,
        long,
        short,
        shifts,
        momentum: {
            even: now_shift.even - then_shift.even,
            over: now_shift.over - then_shift.over,
            match: now_shift.match.map((m, d) => m - then_shift.match[d]),
        },
        parity_streak: streakOf(recent, d => (d % 2 ? 'odd' : 'even')),
        size_streak: streakOf(recent, d => (d >= OVER_THRESHOLD ? 'over' : 'under')),
        gaps: gapsOf(digits),
        entropy: {
            long: long.entropy,
            short: short.entropy,
            long_deficit,
            short_deficit,
            trend: short_deficit - long_deficit,
        },
        events: [],
    };
    // On the tick before: the stream one digit shorter, read through the same windows.
    if (digits.length > 1) features.events = crossEvents(features, coreLike(digits.slice(0, -1), { long, short }));
    return features;
};

/**
 * The streaming form: push one digit per tick, get its features back. Keeps the last 5000 digits (the longest
 * window plus the momentum span) and a log of crossover events.
 */
export class DigitAnalyzer {
    private digits: number[] = [];
    readonly log: (TCrossEvent & { tick: number })[] = [];
    private ticks = 0;
    static readonly MAX_LOG = 200;

    analyze(digit: number): TDigitFeatures {
        if (!Number.isInteger(digit) || digit < 0 || digit > 9) throw new Error(`Not a digit: ${digit}`);
        this.ticks += 1;
        this.digits.push(digit);
        const keep = WINDOWS[WINDOWS.length - 1] + MOMENTUM_SPAN;
        if (this.digits.length > keep) this.digits.splice(0, this.digits.length - keep);
        const features = analyzeDigits(this.digits)!;
        features.events.forEach(e => this.log.push({ ...e, tick: this.ticks }));
        if (this.log.length > DigitAnalyzer.MAX_LOG) this.log.splice(0, this.log.length - DigitAnalyzer.MAX_LOG);
        return features;
    }

    reset() {
        this.digits = [];
        this.log.length = 0;
        this.ticks = 0;
    }
}
