// Composite scores: turns the digit features (analysis.ts) into one score per tradeable pick, −1 to +1.
//
// Per pick (Even, Odd, Over b, Under b, Matches d, Differs d), each term is normalised to −1…+1 and weighted:
//   edge      share in the long window − fair chance (pp)
//   z         z-score of that share in the long window
//   shift     share in the last SHIFT_WINDOW ticks − share in the long window (pp)
//   momentum  that shift now − MOMENTUM_SPAN ticks ago (pp)
//   gap       Matches/Differs only: ticks since the digit last appeared against the expected EXPECTED_GAP (9). This model reads
//             a gap as trend (a digit that keeps appearing is hot), so a short gap favours Matches, a long one
//             Differs.
// Then confluence adjusts the scores:
//   - Even/Odd and Over/Under both strong (|z| ≥ 2): the digits in both (e.g. Even + Over → 6, 8) dominate, so
//     both sides get a boost;
//   - the hottest digit (match z ≥ SIGNAL_Z for Matches/Differs) backs the Even/Odd side it belongs to and weakens the other;
//   - concentrating regime (entropy falling lately, the short window's hottest digit rising): Matches on it is
//     favoured;
//   - random regime (entropy at its fair level, Even/Odd near 50%): directional picks are halved, Differs on the
//     coldest digit gets a boost.
// Confidence (%) maps the score to 0-100 and shrinks toward 50 when the long window has fewer than
// FULL_CONFIDENCE_TICKS ticks, so a short sample can't look sure.

import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import { MOMENTUM_SPAN, OVER_THRESHOLD, TDigitFeatures, TWindowStats, zScore } from './analysis';

export type TPickFamily = 'evenodd' | 'overunder' | 'matchesdiffers';

export type TDigitPick = {
    contract: TDigitContract;
    barrier: number | null;
    family: TPickFamily;
    /** "EVEN", "OVER 3", "DIFFERS 7". */
    label: string;
    /** The digits that win. */
    wins: number[];
    /** Fair chance of winning one tick, 0-1. */
    fair: number;
};

export type TRegime = 'concentrated' | 'random' | 'trending' | 'normal';

export type TPickScore = TDigitPick & {
    /** Win share (%) in the long window and in the last SHIFT_WINDOW ticks. */
    long_pct: number;
    short_pct: number;
    /** long_pct − fair (pp), and its z-score. */
    edge: number;
    z: number;
    shift: number;
    momentum: number;
    /** Composite before and after confluence, −1 to 1. */
    base: number;
    score: number;
    /** 0-100. */
    confidence: number;
    /** Confluence notes that changed this pick's score. */
    notes: string[];
};

export type TComposite = {
    /** Every pick, best score first. */
    ranked: TPickScore[];
    regime: TRegime;
    /** Plain-language confluence findings for the whole market. */
    confluence: string[];
    /** Ticks in the long window. */
    samples: number;
};

export const FULL_CONFIDENCE_TICKS = 1000;
/**
 * Weights of the terms. Every term is in standard-deviation units of its own sample (a fair RNG's spread for that
 * pick on that many ticks), brought to −1…+1 by tanh, so a family with a small fair chance (Matches 10%) isn't
 * favoured by its smaller swings and noisy short windows can't outweigh the long-window evidence.
 */
const WEIGHTS = {
    binary: { edge: 0.25, z: 0.4, shift: 0.2, momentum: 0.15, gap: 0 },
    match: { edge: 0.25, z: 0.4, shift: 0.15, momentum: 0.1, gap: 0.1 },
};
export const STRONG_Z = 2;
/** Expected ticks since a digit last appeared on a fair RNG (geometric, p = 0.1: (1 − p) / p). */
export const EXPECTED_GAP = 9;
/**
 * The z a pick needs for a Signal, by family. Each family compares a different number of picks (2, 10, 20), and
 * the more picks are compared the more often one of them reaches z 2 by chance alone, so the bar rises to keep
 * about a 5% false-alarm rate per family on a fair RNG.
 */
export const SIGNAL_Z: Record<TPickFamily, number> = { evenodd: 2, overunder: 2.3, matchesdiffers: 2.8 };
const CONFLUENCE_BOOST = 0.1;
/** Entropy deficit change (short − long) that counts as concentrating: about 2.4σ on 100 ticks. */
const CONCENTRATING = 0.05;

const DIGITS = Array.from({ length: 10 }, (_, d) => d);
const clamp = (n: number) => Math.max(-1, Math.min(1, n));
// Normalises a term to −1…+1 smoothly (tanh), so a much stronger reading still ranks above a merely strong one.
const soft = (n: number) => Math.tanh(n);

/** What the Scanner trades: Even/Odd, Over 1-5, Under 4-8 (the far barriers pay too little), Matches/Differs 0-9. */
export const PICKS: TDigitPick[] = [
    { contract: 'DIGITEVEN', barrier: null, family: 'evenodd', label: 'EVEN', wins: [0, 2, 4, 6, 8], fair: 0.5 },
    { contract: 'DIGITODD', barrier: null, family: 'evenodd', label: 'ODD', wins: [1, 3, 5, 7, 9], fair: 0.5 },
    ...[1, 2, 3, 4, 5].map(b => ({
        contract: 'DIGITOVER' as const,
        barrier: b,
        family: 'overunder' as const,
        label: `OVER ${b}`,
        wins: DIGITS.filter(d => d > b),
        fair: (9 - b) / 10,
    })),
    ...[4, 5, 6, 7, 8].map(b => ({
        contract: 'DIGITUNDER' as const,
        barrier: b,
        family: 'overunder' as const,
        label: `UNDER ${b}`,
        wins: DIGITS.filter(d => d < b),
        fair: b / 10,
    })),
    ...DIGITS.flatMap(d => [
        {
            contract: 'DIGITMATCH' as const,
            barrier: d,
            family: 'matchesdiffers' as const,
            label: `MATCHES ${d}`,
            wins: [d],
            fair: 0.1,
        },
        {
            contract: 'DIGITDIFF' as const,
            barrier: d,
            family: 'matchesdiffers' as const,
            label: `DIFFERS ${d}`,
            wins: DIGITS.filter(x => x !== d),
            fair: 0.9,
        },
    ]),
];

const shareOf = (s: TWindowStats, wins: number[]) => wins.reduce((sum, d) => sum + s.pct[d], 0);

// One fair-RNG standard deviation (percentage points) of a share with fair chance p on n ticks.
const sigma = (p: number, n: number) => (n ? 100 * Math.sqrt((p * (1 - p)) / n) : 1);

const baseScore = (pick: TDigitPick, f: TDigitFeatures) => {
    const is_match = pick.family === 'matchesdiffers';
    const long_pct = shareOf(f.long, pick.wins);
    const short_pct = shareOf(f.short, pick.wins);
    const edge = long_pct - pick.fair * 100;
    const z = zScore((long_pct / 100) * f.long.n, f.long.n, pick.fair);
    const shift = short_pct - long_pct;
    // Momentum: the pick's share of the shift, now against MOMENTUM_SPAN ticks ago (summed over its digits).
    const momentum = pick.wins.reduce((sum, d) => sum + f.momentum.match[d], 0);
    const w = WEIGHTS[is_match ? 'match' : 'binary'];
    // In σ units. The edge as an effect size, in σ of a 1000-tick sample whatever the window (how big the lean
    // is; z is how sure it is). The shift against the short window's spread. The momentum against the spread of
    // MOMENTUM_SPAN ticks entering and leaving the short window.
    // The long-window terms are scaled by the family's Signal bar (SIGNAL_Z), so a z of 2 on one of 20
    // Matches/Differs picks counts for less than on Even/Odd, as it is weaker evidence.
    const bar = 1.5 * SIGNAL_Z[pick.family];
    const edge_term = soft(edge / (bar * sigma(pick.fair, Math.min(f.long.n, 1000))));
    const shift_term = soft(shift / (3 * sigma(pick.fair, f.short.n)));
    const momentum_term = soft(
        momentum / ((3 * Math.sqrt(2 * MOMENTUM_SPAN) * sigma(pick.fair, f.short.n)) / Math.sqrt(f.short.n))
    );
    let gap_term = 0;
    if (is_match && pick.barrier !== null) {
        // Trend reading: seen lately (short gap) → hot → Matches; long gap → cold → Differs.
        const hot = soft((EXPECTED_GAP - f.gaps[pick.barrier]) / 10);
        gap_term = pick.contract === 'DIGITMATCH' ? hot : -hot;
    }
    const base =
        w.edge * edge_term + w.z * soft(z / bar) + w.shift * shift_term + w.momentum * momentum_term + w.gap * gap_term;
    return { long_pct, short_pct, edge, z, shift, momentum, base };
};

const confidenceOf = (score: number, samples: number) => {
    const sure = Math.min(1, samples / FULL_CONFIDENCE_TICKS);
    return Math.round(50 + 50 * score * sure);
};

export const regimeOf = (f: TDigitFeatures): TRegime => {
    // The digit concentrating lately: the short window's hottest, rising above its long-window share.
    const lately = f.short.hot;
    if (f.entropy.trend >= CONCENTRATING && f.short.pct[lately] > f.long.pct[lately]) return 'concentrated';
    // A single digit far off fair needs the Matches/Differs bar: with 10 digits, one reaches |z| 2 by chance often.
    const digit_off = f.long.match_z.some(z => Math.abs(z) >= SIGNAL_Z.matchesdiffers);
    if (Math.abs(f.long.even_z) < 1 && Math.abs(f.long.over_z) < 1 && !digit_off) return 'random';
    const strong = Math.abs(f.long.even_z) >= STRONG_Z || Math.abs(f.long.over_z) >= STRONG_Z || digit_off;
    return strong ? 'trending' : 'normal';
};

export const REGIME_TEXT: Record<TRegime, string> = {
    concentrated: 'concentrating: a few digits dominate lately',
    random: 'random: close to fair everywhere, no directional bias',
    trending: 'trending: a side or digit is strongly off fair',
    normal: 'normal: mild deviations only',
};

/** Scores every pick on the features, applies the confluence rules, ranks them. */
export const composite = (f: TDigitFeatures, picks: TDigitPick[] = PICKS): TComposite => {
    const regime = regimeOf(f);
    const scored = picks.map(p => {
        const b = baseScore(p, f);
        return { ...p, ...b, score: b.base, confidence: 0, notes: [] as string[] };
    });
    const confluence: string[] = [];
    const adjust = (match: (p: TPickScore) => boolean, by: number, note: string) => {
        scored.forEach(p => {
            if (!match(p)) return;
            p.score = clamp(p.score + by);
            p.notes.push(note);
        });
    };

    const { even_z, over_z } = f.long;
    // Even/Odd and Over/Under both strong: the digits in both lead.
    if (Math.abs(even_z) >= STRONG_Z && Math.abs(over_z) >= STRONG_Z) {
        const parity = even_z > 0 ? 'EVEN' : 'ODD';
        const size = over_z > 0 ? 'OVER' : 'UNDER';
        const digits = DIGITS.filter(
            d => d % 2 === (even_z > 0 ? 0 : 1) && (over_z > 0 ? d >= OVER_THRESHOLD : d < OVER_THRESHOLD)
        );
        const note = `${parity} + ${size} both strong → digits ${digits.join(', ')} dominate`;
        confluence.push(note);
        adjust(p => p.label === parity || p.label.startsWith(`${size} `), CONFLUENCE_BOOST, note);
    }

    // The hottest digit (clearly hot: past the Matches/Differs bar) backs its own parity side.
    const hot = f.long.hot;
    if (f.long.match_z[hot] >= SIGNAL_Z.matchesdiffers) {
        const side = hot % 2 ? 'ODD' : 'EVEN';
        const note = `Hot digit ${hot} (${f.long.pct[hot].toFixed(1)}%, z ${f.long.match_z[hot].toFixed(1)}) backs ${side}`;
        confluence.push(note);
        adjust(p => p.label === side, CONFLUENCE_BOOST, note);
        adjust(p => p.family === 'evenodd' && p.label !== side, -CONFLUENCE_BOOST, `Conflicts with hot digit ${hot}`);
    }

    if (regime === 'concentrated') {
        const lately = f.short.hot;
        const note = `Entropy falling while digit ${lately} rises: Matches ${lately} favoured`;
        confluence.push(note);
        adjust(p => p.label === `MATCHES ${lately}`, 1.5 * CONFLUENCE_BOOST, note);
    } else if (regime === 'random') {
        const cold = f.long.cold;
        const note = `Random regime: directional picks halved, Differs ${cold} (coldest) favoured`;
        confluence.push(note);
        scored.forEach(p => {
            if (p.family === 'matchesdiffers') return;
            p.score /= 2;
            p.notes.push('Random regime: halved');
        });
        adjust(p => p.label === `DIFFERS ${cold}`, CONFLUENCE_BOOST, note);
    }

    scored.forEach(p => (p.confidence = confidenceOf(p.score, f.long.n)));
    const ranked = scored.sort((a, b) => b.score - a.score);
    return { ranked, regime, confluence, samples: f.long.n };
};
