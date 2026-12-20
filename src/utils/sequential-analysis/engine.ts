// Sequential signal engine: one analysis pass in five stages, run in order on the same ticks.
//
//   1. Distribution analysis: each outcome's share (%) in every rolling window, longest to shortest.
//   2. Inter-window momentum: how that share shifts from one window to the next, window by window.
//   3. Distribution-momentum correlation: whether the edge over the fair chance is building toward the
//      most recent ticks (Pearson r of edge against recency) and how consistent it is.
//   4. Pattern recognition: classifies the relationship (sustained dominance, accelerating trend,
//      exhaustion, noise) and scores a confidence from significance, consistency and momentum.
//   5. Signal validation (in the session, see analyst.ts): the same pick has to pass on a second pass with
//      new ticks before it becomes a signal.
//
// Covers every synthetic contract the bots trade: Even/Odd, Over/Under, Matches/Differs (last digit) and
// Rise/Fall (tick direction). Pure functions, no UI.

import type { TBotContract } from '@/utils/agent/even-odd-bot';
import { nTickMoves } from '@/utils/rise-fall/settlement';

export const SEQ_WINDOWS = [1000, 500, 250, 100, 50, 25] as const;
export type TSeqWindow = (typeof SEQ_WINDOWS)[number];

export type TSeqFamily = 'evenodd' | 'overunder' | 'matchesdiffers' | 'risefall';

export type TSeqCandidate = {
    contract: TBotContract;
    barrier: number | null;
    family: TSeqFamily;
    /** "EVEN", "OVER 3", "DIFFERS 7", "RISE". */
    label: string;
    /** The fair chance of winning one tick, 0-1. */
    fair: number;
};

export type TSeqPattern = 'sustained' | 'accelerating' | 'exhaustion' | 'noise';

export type TSeqResult = TSeqCandidate & {
    /** Stage 1: share (%) per window, in SEQ_WINDOWS order (longest first). */
    shares: number[];
    /** Stage 1: z-score of each window's share against the fair chance. */
    z: number[];
    /** Stage 2: share shift (percentage points) from each window to the next shorter one. */
    deltas: number[];
    rising_steps: number;
    /** Stage 3: windows whose share beats the fair chance. */
    edge_windows: number;
    /** Stage 3: Pearson r of edge against recency (−1 to 1); positive = building toward recent ticks. */
    correlation: number;
    long_edge: number;
    recent_edge: number;
    /** Stage 4. */
    pattern: TSeqPattern;
    confidence: number;
    passes: boolean;
};

export type TSeqReport = {
    samples: number;
    /** Every candidate, best first. */
    ranked: TSeqResult[];
    best: TSeqResult | null;
};

export const SIGNAL_CONFIDENCE = 65;
export const MIN_Z_LONG = 2.7;
const MIN_Z_MID = 1.8;
const MIN_SAMPLES = SEQ_WINDOWS[0];

// ── Candidates ──

const digitCandidates = (): TSeqCandidate[] => {
    const list: TSeqCandidate[] = [
        { contract: 'DIGITEVEN', barrier: null, family: 'evenodd', label: 'EVEN', fair: 0.5 },
        { contract: 'DIGITODD', barrier: null, family: 'evenodd', label: 'ODD', fair: 0.5 },
    ];
    // Deriv's Over barriers run 0-8 and Under 1-9; the far ends pay too little to trade.
    for (let b = 1; b <= 5; b++)
        list.push({ contract: 'DIGITOVER', barrier: b, family: 'overunder', label: `OVER ${b}`, fair: (9 - b) / 10 });
    for (let b = 4; b <= 8; b++)
        list.push({ contract: 'DIGITUNDER', barrier: b, family: 'overunder', label: `UNDER ${b}`, fair: b / 10 });
    for (let d = 0; d <= 9; d++) {
        list.push({ contract: 'DIGITMATCH', barrier: d, family: 'matchesdiffers', label: `MATCHES ${d}`, fair: 0.1 });
        list.push({ contract: 'DIGITDIFF', barrier: d, family: 'matchesdiffers', label: `DIFFERS ${d}`, fair: 0.9 });
    }
    return list;
};

export const DIGIT_CANDIDATES = digitCandidates();
export const RISE_FALL_CANDIDATES: TSeqCandidate[] = [
    { contract: 'CALL', barrier: null, family: 'risefall', label: 'RISE', fair: 0.5 },
    { contract: 'PUT', barrier: null, family: 'risefall', label: 'FALL', fair: 0.5 },
];

// ── Outcomes ──

/** Whether one last digit wins for a digit candidate. */
export const winsDigit = (candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>, digit: number): boolean => {
    const b = candidate.barrier ?? 0;
    switch (candidate.contract) {
        case 'DIGITEVEN':
            return digit % 2 === 0;
        case 'DIGITODD':
            return digit % 2 === 1;
        case 'DIGITOVER':
            return digit > b;
        case 'DIGITUNDER':
            return digit < b;
        case 'DIGITMATCH':
            return digit === b;
        case 'DIGITDIFF':
            return digit !== b;
        default:
            return false;
    }
};

/** One-tick moves: +1 up, −1 down, 0 flat (flat ticks lose both Rise and Fall). See nTickMoves for N ticks. */
export const movesOf = (prices: number[]): number[] => prices.slice(1).map((price, i) => Math.sign(price - prices[i]));

/** Whether one tick move wins for a Rise/Fall candidate. */
export const winsMove = (candidate: Pick<TSeqCandidate, 'contract'>, move: number): boolean =>
    candidate.contract === 'CALL' ? move > 0 : candidate.contract === 'PUT' ? move < 0 : false;

/** Whether one sample (a digit, or a move for Rise/Fall) wins for the candidate. */
export const winsSample = (candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>, sample: number) =>
    candidate.contract === 'CALL' || candidate.contract === 'PUT'
        ? winsMove(candidate, sample)
        : winsDigit(candidate, sample);

// ── Stages ──

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const pearson = (xs: number[], ys: number[]) => {
    const n = xs.length;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < n; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        dx += (xs[i] - mx) ** 2;
        dy += (ys[i] - my) ** 2;
    }
    return dx && dy ? num / Math.sqrt(dx * dy) : 0;
};

/** Stage 1: share (%) of winning samples in each window. */
export const distribution = (candidate: TSeqCandidate, samples: number[]) =>
    SEQ_WINDOWS.map(w => {
        const slice = samples.slice(-w);
        const wins = slice.reduce((n, s) => n + (winsSample(candidate, s) ? 1 : 0), 0);
        return slice.length ? (wins / slice.length) * 100 : 0;
    });

/** Stage 2: shift (pp) from each window to the next shorter one. */
export const momentum = (shares: number[]) => shares.slice(1).map((share, i) => share - shares[i]);

const evaluate = (candidate: TSeqCandidate, samples: number[]): TSeqResult => {
    const fair_pct = candidate.fair * 100;
    // Stage 1
    const shares = distribution(candidate, samples);
    const z = SEQ_WINDOWS.map((w, i) => {
        const n = Math.min(w, samples.length);
        const sd = Math.sqrt((candidate.fair * (1 - candidate.fair)) / n) * 100;
        return sd ? (shares[i] - fair_pct) / sd : 0;
    });
    // Stage 2
    const deltas = momentum(shares);
    const rising_steps = deltas.filter(d => d > 0).length;
    // Stage 3
    const edges = shares.map(s => s - fair_pct);
    const edge_windows = edges.filter(e => e > 0).length;
    const recency = edges.map((_, i) => i); // longest window first, so a higher index is more recent
    const correlation = pearson(recency, edges);
    const long_edge = (edges[0] + edges[1] + edges[2]) / 3;
    const recent_edge = (edges[3] + edges[4] + edges[5]) / 3;
    // Stage 4
    let pattern: TSeqPattern = 'noise';
    if (long_edge > 0 && recent_edge < 0 && correlation < -0.5) pattern = 'exhaustion';
    else if (edge_windows >= 5 && correlation >= 0.6 && recent_edge > long_edge && long_edge > 0)
        pattern = 'accelerating';
    else if (edge_windows === SEQ_WINDOWS.length) pattern = 'sustained';

    // The long windows carry the statistical evidence; with ~30 outcomes checked at once, a lean has to be
    // well clear of chance (z ≥ MIN_Z_LONG over 1000 ticks) before it counts.
    const significance = (clamp(z[0] / 3, 0, 1) + clamp(z[1] / 3, 0, 1)) / 2;
    const consistency = edge_windows / SEQ_WINDOWS.length;
    const drive = pattern === 'accelerating' ? (correlation + 1) / 2 : pattern === 'sustained' ? 0.6 : 0;
    const confidence = Math.round(100 * (0.5 * significance + 0.3 * consistency + 0.2 * drive));
    const passes =
        (pattern === 'accelerating' || pattern === 'sustained') &&
        z[0] >= MIN_Z_LONG &&
        z[1] >= MIN_Z_MID &&
        confidence >= SIGNAL_CONFIDENCE &&
        samples.length >= MIN_SAMPLES;

    return {
        ...candidate,
        shares: shares.map(round1),
        z: z.map(v => Math.round(v * 100) / 100),
        deltas: deltas.map(round1),
        rising_steps,
        edge_windows,
        correlation: Math.round(correlation * 100) / 100,
        long_edge: round1(long_edge),
        recent_edge: round1(recent_edge),
        pattern,
        confidence,
        passes,
    };
};

export const rankResults = (a: TSeqResult, b: TSeqResult) =>
    Number(b.passes) - Number(a.passes) || b.confidence - a.confidence || b.recent_edge - a.recent_edge;

/**
 * One full pass (stages 1-4) over digits and, when prices are given, Rise/Fall. A Rise/Fall sample is one
 * `rise_fall_ticks`-tick contract: the price N ticks after an entry against the entry price (nTickMoves), not the
 * last tick against the one before it. Digit samples are the last digits, whatever the duration.
 */
export const analyse = ({
    digits,
    prices,
    families,
    rise_fall_ticks = 1,
}: {
    digits: number[];
    prices?: number[];
    families?: TSeqFamily[];
    rise_fall_ticks?: number;
}): TSeqReport => {
    const allow = (c: TSeqCandidate) => !families || families.includes(c.family);
    const ranked: TSeqResult[] = [];
    if (digits.length) DIGIT_CANDIDATES.filter(allow).forEach(c => ranked.push(evaluate(c, digits)));
    let moves = 0;
    if (prices && prices.length > 1) {
        const samples = nTickMoves(prices, rise_fall_ticks);
        moves = samples.length;
        if (samples.length) RISE_FALL_CANDIDATES.filter(allow).forEach(c => ranked.push(evaluate(c, samples)));
    }
    ranked.sort(rankResults);
    return { samples: digits.length || moves, ranked, best: ranked[0] ?? null };
};

export const PATTERN_NAME: Record<TSeqPattern, string> = {
    sustained: 'Sustained dominance',
    accelerating: 'Accelerating trend',
    exhaustion: 'Exhaustion (avoid)',
    noise: 'No structure',
};

// ── Pullback ──
//
// A double pullback before every entry: the first pullback (pullbackLength samples in a row against the signal),
// then CONFIRM_SAMPLES in a row on the signal's side, then a second pullback of SECOND_PULLBACK samples in a row
// against it, and the trade fires. Matches and Differs bet on one digit and skip it.

/** Samples in a row on the signal's side that confirm it after the first pullback. */
export const CONFIRM_SAMPLES = 2;
/** Samples in a row against the signal that make the second pullback, after which the trade fires. */
export const SECOND_PULLBACK = 2;

export type TPullbackStage = 'first' | 'confirm' | 'second';
export type TPullback = {
    /** Samples in a row against the signal in the current pullback. */
    against: number;
    done: boolean;
    /** Where the wait is; absent means the first pullback. */
    stage?: TPullbackStage;
    /** Samples in a row on the signal's side while confirming. */
    confirm?: number;
};

export const PULLBACK_START: TPullback = { against: 0, done: false, stage: 'first', confirm: 0 };

/**
 * How many samples in a row against the signal make its first pullback. Matches and Differs bet on one digit and
 * need none. Over 0/1/2 and Under 9/8/7 lose on only a few digits (the barrier digit included: Under 7 loses on
 * 7, 8 and 9), so 2 in a row is already a pullback. Every other Over/Under, Even/Odd and Rise/Fall needs 3.
 */
export const pullbackLength = (candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>) => {
    const { contract, barrier } = candidate;
    if (contract === 'DIGITMATCH' || contract === 'DIGITDIFF') return 0;
    if (contract === 'DIGITOVER' && typeof barrier === 'number' && barrier <= 2) return 2;
    if (contract === 'DIGITUNDER' && typeof barrier === 'number' && barrier >= 7) return 2;
    return 3;
};

/**
 * One new sample during the pullback watch (see the double pullback above). A sample that breaks a run starts that
 * run again: a winning sample during a pullback, a losing one while confirming.
 */
export const pullbackStep = (
    candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>,
    state: TPullback,
    sample: number,
    length = pullbackLength(candidate)
): TPullback => {
    if (state.done || length <= 0) return { ...state, done: true };
    const stage = state.stage ?? 'first';
    const wins = winsSample(candidate, sample);
    if (stage === 'confirm') {
        if (!wins) return { against: 0, done: false, stage, confirm: 0 };
        const confirm = (state.confirm ?? 0) + 1;
        if (confirm >= CONFIRM_SAMPLES) return { against: 0, done: false, stage: 'second', confirm };
        return { against: 0, done: false, stage, confirm };
    }
    if (wins) return { against: 0, done: false, stage, confirm: 0 };
    const against = state.against + 1;
    if (stage === 'second') return { against, done: against >= SECOND_PULLBACK, stage, confirm: 0 };
    if (against >= length) return { against: 0, done: false, stage: 'confirm', confirm: 0 };
    return { against, done: false, stage, confirm: 0 };
};

/** What the wait is on now, e.g. "Pullback 1: 2/3", "Confirming on EVEN: 1/2", "Pullback 2: 1/2". */
export const pullbackProgress = (
    candidate: Pick<TSeqCandidate, 'contract' | 'barrier' | 'label'>,
    state: TPullback
): string => {
    const stage = state.stage ?? 'first';
    if (stage === 'confirm') return `Confirming on ${candidate.label}: ${state.confirm ?? 0}/${CONFIRM_SAMPLES}`;
    if (stage === 'second') return `Pullback 2: ${state.against}/${SECOND_PULLBACK}`;
    return `Pullback 1: ${state.against}/${pullbackLength(candidate)}`;
};

/** The whole wait in words, e.g. "3 against, 2 on EVEN, 2 against, then fire". */
export const pullbackPlan = (candidate: Pick<TSeqCandidate, 'contract' | 'barrier' | 'label'>): string =>
    `${pullbackLength(candidate)} against, ${CONFIRM_SAMPLES} on ${candidate.label}, ${SECOND_PULLBACK} against, then fire`;

/** Consecutive samples against the candidate at the end of the list. */
export const againstRun = (candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>, samples: number[]) => {
    let run = 0;
    for (let i = samples.length - 1; i >= 0 && !winsSample(candidate, samples[i]); i--) run++;
    return run;
};
