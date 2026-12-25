// The Scanner's use of the digit framework: one asset's ticks and the contracts it may trade → its best pick,
// a quality (SIGNAL / WATCH / REJECT) and the findings shown on its card. Digit contracts (Even/Odd,
// Over/Under, Matches/Differs) are read by the framework (analysis.ts + composite.ts); Rise/Fall, which the
// framework doesn't cover, keeps the sequential engine.

import type { TBotContract } from '@/utils/agent/even-odd-bot';
import type { TScanFacts, TScanQuality } from '@/utils/scanner/types';
import {
    MIN_Z_LONG,
    PATTERN_NAME,
    SEQ_WINDOWS,
    SIGNAL_CONFIDENCE,
    TSeqResult,
} from '@/utils/sequential-analysis/engine';
import { scanTicks as scanRiseFall } from '@/utils/sequential-analysis/scanner';
import { analyzeDigits, ci95, MOMENTUM_SPAN, TDigitFeatures } from './analysis';
import { composite, FULL_CONFIDENCE_TICKS, PICKS, REGIME_TEXT, SIGNAL_Z, TComposite, TPickScore } from './composite';

/** A Signal must also hold on the ticks as they stood this many ticks ago. */
export const VALIDATION_LAG = 5;
/** Ticks the Scanner asks for per asset: the 1000-tick window, momentum, validation and one spare. */
export const SCAN_TICKS = FULL_CONFIDENCE_TICKS + MOMENTUM_SPAN + VALIDATION_LAG + 1;
/** Rounds per scan: every market is scanned again on fresh ticks each round. */
export const SCAN_ROUNDS = 3;
/** Rounds the same pick must be a Signal in before the Scanner calls it one. */
export const ROUNDS_TO_CONFIRM = 2;

export const SIGNAL_SCORE = 0.5;
const WATCH_SCORE = 0.35;
const WATCH_Z_MARGIN = 0.5;

export const SCAN_STAGES = [
    'Digit distribution',
    'Balance (z-scores)',
    'Shift & momentum',
    'Hot/cold & entropy',
    'Confluence score',
] as const;

export type TScanPick = {
    contract: TBotContract;
    barrier: number | null;
    label: string;
    confidence: number;
    /** Meets the Signal rule on this round's ticks. */
    passes: boolean;
};

export type TAssetScan = {
    best: TScanPick;
    validated: boolean;
    quality: TScanQuality;
    reasons: string[];
    /** The numbers behind the pick, for the Scanner's advice. */
    facts: TScanFacts;
};

const DIGIT_CONTRACTS = new Set<TBotContract>([
    'DIGITEVEN',
    'DIGITODD',
    'DIGITOVER',
    'DIGITUNDER',
    'DIGITMATCH',
    'DIGITDIFF',
]);
const QUALITY_RANK: Record<TScanQuality, number> = { SIGNAL: 2, WATCH: 1, REJECT: 0 };

const f1 = (n: number) => n.toFixed(1);
const pp = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
const pp2 = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;
const CLASS_NAME = { balanced: 'Balanced', leaning: 'Leaning', strong: 'Strong', extreme: 'Extreme' } as const;

/**
 * The Signal rule: a strong composite, a strong z in the long window (higher for families that compare more
 * picks, see SIGNAL_Z), the short window not against it, a full sample, and not a random market for Even/Odd or
 * Over/Under.
 */
export const meetsSignal = (p: TPickScore, c: TComposite) =>
    p.score >= SIGNAL_SCORE &&
    p.z >= SIGNAL_Z[p.family] &&
    p.shift >= 0 &&
    c.samples >= FULL_CONFIDENCE_TICKS &&
    !(c.regime === 'random' && p.family !== 'matchesdiffers');

/** Watch: close to the Signal bar (score and z each a step below it). */
export const meetsWatch = (p: TPickScore) => p.score >= WATCH_SCORE && p.z >= SIGNAL_Z[p.family] - WATCH_Z_MARGIN;

type TStageDetails = Record<'distribution' | 'balance' | 'shift' | 'hotcold' | 'confluence', string>;

/** What each analysis stage found for one pick (shared by the Scanner's card and the Agent's analyst). */
export const stageDetails = (p: TPickScore, f: TDigitFeatures, c: TComposite): TStageDetails => {
    const n = f.long.n;
    const z_class =
        Math.abs(p.z) < 1 ? 'balanced' : Math.abs(p.z) < 2 ? 'leaning' : Math.abs(p.z) < 3 ? 'strong' : 'extreme';
    const windows = f.windows
        .filter(w => w.n === w.window)
        .map(w => `${w.window}→${f1(p.wins.reduce((s, d) => s + w.pct[d], 0))}%`)
        .join(' ');
    const cold = f.long.cold;
    return {
        distribution: `${p.label} ${f1(p.long_pct)}% ±${f1(ci95(p.long_pct, n))} in ${n} ticks (fair ${Math.round(
            p.fair * 100
        )}%) · ${windows}`,
        balance: `z ${pp(p.z)} → ${CLASS_NAME[z_class]} · Even ${f1(f.long.even_pct)}% (z ${pp(f.long.even_z)}), Over ${f1(
            f.long.over_pct
        )}% (z ${pp(f.long.over_z)})`,
        shift: `last ${f.short.window} ${pp(p.shift)} pp vs ${n}, momentum ${pp(p.momentum)} pp over ${MOMENTUM_SPAN} ticks · streak ${
            f.parity_streak.length
        } ${f.parity_streak.side}`,
        hotcold: `hottest ${f.long.hot} (${f1(f.long.pct[f.long.hot])}%), coldest ${cold} (${f1(
            f.long.pct[cold]
        )}%, gap ${f.gaps[cold]}) · entropy ${f.entropy.long.toFixed(3)}/2.303 ${entropyTrend(f)}`,
        confluence: `score ${pp2(p.score)} (base ${pp2(p.base)}) · regime ${REGIME_TEXT[c.regime]}${
            p.notes.length ? ` · ${p.notes.join('; ')}` : ''
        }`,
    };
};

const entropyTrend = (f: TDigitFeatures) =>
    f.entropy.trend > 0.02 ? 'tightening' : f.entropy.trend < -0.02 ? 'loosening' : 'steady';

/** What each stage found, in order, for the result card. */
const stageFindings = (p: TPickScore, f: TDigitFeatures, c: TComposite, validated: boolean): string[] => {
    const d = stageDetails(p, f, c);
    return [
        `Distribution: ${d.distribution}`,
        `Balance: ${d.balance}`,
        `Shift: ${d.shift}`,
        `Hot/cold: ${d.hotcold}`,
        `Confluence: ${d.confluence}`,
        `Validation: ${
            meetsSignal(p, c)
                ? validated
                    ? `held ${VALIDATION_LAG} ticks ago too`
                    : 'new, not yet held'
                : 'Signal rule not met'
        }`,
    ];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

const digitFacts = (p: TPickScore, f: TDigitFeatures, c: TComposite, validated: boolean): TScanFacts => ({
    family: p.family,
    label: p.label,
    long_pct: round1(p.long_pct),
    short_pct: round1(p.short_pct),
    short_window: f.short.window,
    fair_pct: Math.round(p.fair * 100),
    ticks: f.long.n,
    z: round2(p.z),
    z_bar: SIGNAL_Z[p.family],
    shift: round1(p.shift),
    momentum: round1(p.momentum),
    score: round2(p.score),
    score_bar: SIGNAL_SCORE,
    regime: c.regime,
    entropy: entropyTrend(f),
    gap: p.family === 'matchesdiffers' && p.barrier !== null ? f.gaps[p.barrier] : undefined,
    passes: meetsSignal(p, c),
    validated,
});

const SHORT_INDEX = SEQ_WINDOWS.indexOf(100);

// `samples`: the N-tick contracts the ticks held, so the windows are named by what they really read.
const riseFallFacts = (r: TSeqResult, validated: boolean, samples: number, contract_ticks: number): TScanFacts => ({
    family: 'risefall',
    label: r.label,
    long_pct: r.shares[0],
    short_pct: r.shares[SHORT_INDEX],
    short_window: Math.min(SEQ_WINDOWS[SHORT_INDEX], samples),
    fair_pct: Math.round(r.fair * 100),
    ticks: Math.min(SEQ_WINDOWS[0], samples),
    contract_ticks,
    z: r.z[0],
    z_bar: MIN_Z_LONG,
    shift: round1(r.shares[SHORT_INDEX] - r.shares[0]),
    pattern: PATTERN_NAME[r.pattern],
    confidence_bar: SIGNAL_CONFIDENCE,
    passes: r.passes,
    validated,
});

const scanDigitTicks = (digits: number[], contracts: TBotContract[]): TAssetScan | null => {
    const allowed = PICKS.filter(p => contracts.includes(p.contract));
    if (!allowed.length || digits.length < FULL_CONFIDENCE_TICKS + MOMENTUM_SPAN) return null;
    const f = analyzeDigits(digits);
    if (!f) return null;
    const c = composite(f, allowed);
    const best = c.ranked[0];
    if (!best) return null;
    const passes = meetsSignal(best, c);
    let validated = false;
    if (passes && digits.length > FULL_CONFIDENCE_TICKS + MOMENTUM_SPAN + VALIDATION_LAG) {
        const before = analyzeDigits(digits.slice(0, -VALIDATION_LAG));
        const c2 = before && composite(before, allowed);
        const then = c2?.ranked.find(p => p.label === best.label);
        validated = !!then && !!c2 && meetsSignal(then, c2);
    }
    const quality: TScanQuality = passes && validated ? 'SIGNAL' : passes || meetsWatch(best) ? 'WATCH' : 'REJECT';
    return {
        best: {
            contract: best.contract,
            barrier: best.barrier,
            label: best.label,
            confidence: best.confidence,
            passes,
        },
        validated,
        quality,
        reasons: stageFindings(best, f, c, validated),
        facts: digitFacts(best, f, c, validated),
    };
};

/** One asset, one round: the best pick among the contracts it may trade. */
/** `rise_fall_ticks`: the bot's tick duration, over which Rise/Fall is scored (digits don't use it). */
export const scanAsset = (
    ticks: { price: number; digit: number }[],
    contracts: TBotContract[],
    { rise_fall_ticks = 1 }: { rise_fall_ticks?: number } = {}
): TAssetScan | null => {
    const digit_cts = contracts.filter(c => DIGIT_CONTRACTS.has(c));
    const rise_fall = contracts.filter(c => !DIGIT_CONTRACTS.has(c));
    const found: TAssetScan[] = [];
    if (digit_cts.length) {
        const d = scanDigitTicks(
            ticks.map(t => t.digit),
            digit_cts
        );
        if (d) found.push(d);
    }
    if (rise_fall.length) {
        const r = scanRiseFall(ticks, rise_fall, { rise_fall_ticks });
        if (r)
            found.push({
                best: r.best,
                validated: r.validated,
                quality: r.quality,
                reasons: r.reasons,
                facts: riseFallFacts(
                    r.best,
                    r.validated,
                    Math.floor((ticks.length - 1) / Math.max(1, Math.floor(rise_fall_ticks) || 1)),
                    Math.max(1, Math.floor(rise_fall_ticks) || 1)
                ),
            });
    }
    found.sort((a, b) => QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality] || b.best.confidence - a.best.confidence);
    return found[0] ?? null;
};

/**
 * One market's result over every round of a scan: the last round's pick, scored by how it did across the
 * rounds. A Signal that did not also pass in ROUNDS_TO_CONFIRM rounds is only a Watch.
 */
export const combineRounds = (rounds: (TAssetScan | null)[]): (TAssetScan & { held: number }) | null => {
    const final = [...rounds].reverse().find(Boolean) ?? null;
    if (!final) return null;
    const label = final.best.label;
    const same = rounds.filter((r): r is TAssetScan => !!r && r.best.label === label);
    const held = same.filter(r => r.best.passes).length;
    const confidence = Math.round(same.reduce((sum, r) => sum + r.best.confidence, 0) / same.length);
    const quality: TScanQuality = final.quality === 'SIGNAL' && held < ROUNDS_TO_CONFIRM ? 'WATCH' : final.quality;
    return {
        ...final,
        best: { ...final.best, confidence },
        quality,
        held,
        reasons: [...final.reasons, `Consistency: ${label} passed in ${held}/${rounds.length} rounds`],
        facts: { ...final.facts, held, rounds: rounds.length },
    };
};
