// One pass of the Agent's analyst (utils/sequential-analysis/analyst.ts) over an asset: digit picks (Even/Odd,
// Over/Under, Matches/Differs) are read by the digit framework, the same reading and Signal rule the Scanner uses
// (analysis.ts, composite.ts, scanner.ts), so the Agent and the Scanner agree on a market. Rise/Fall, which the
// framework doesn't cover, keeps the sequential engine.

import {
    analyse,
    SEQ_WINDOWS,
    SIGNAL_CONFIDENCE,
    TSeqCandidate,
    TSeqFamily,
    TSeqResult,
} from '@/utils/sequential-analysis/engine';
import { analyzeDigits, MOMENTUM_SPAN, SHIFT_WINDOW, TDigitFeatures } from './analysis';
import { composite, PICKS, TComposite, TPickScore } from './composite';
import { meetsSignal, meetsWatch } from './scanner';

export type TMarketResult = TSeqCandidate & {
    /** Win share (%) in the long window and in the last SHIFT_WINDOW ticks (100 moves for Rise/Fall). */
    long_pct: number;
    short_pct: number;
    /** z-score of long_pct. */
    z: number;
    confidence: number;
    /** Meets the Signal rule on this pass. */
    passes: boolean;
    /** Digit picks: the framework's score for this pick. */
    frame?: TPickScore;
    /** Rise/Fall: the sequential engine's result. */
    seq?: TSeqResult;
};

export type TMarketReport = {
    samples: number;
    /** Every pick, those meeting the Signal rule first, then by confidence. */
    ranked: TMarketResult[];
    best: TMarketResult | null;
    /** The framework's reading of the digits; null when no digit pick is analysed. */
    features: TDigitFeatures | null;
    composite: TComposite | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const SHORT_INDEX = SEQ_WINDOWS.indexOf(SHIFT_WINDOW as (typeof SEQ_WINDOWS)[number]);

const fromPick = (p: TPickScore, c: TComposite): TMarketResult => ({
    contract: p.contract,
    barrier: p.barrier,
    family: p.family,
    label: p.label,
    fair: p.fair,
    long_pct: round1(p.long_pct),
    short_pct: round1(p.short_pct),
    z: round2(p.z),
    confidence: p.confidence,
    passes: meetsSignal(p, c),
    frame: p,
});

const fromSeq = (r: TSeqResult): TMarketResult => ({
    contract: r.contract,
    barrier: r.barrier,
    family: r.family,
    label: r.label,
    fair: r.fair,
    long_pct: r.shares[0],
    short_pct: r.shares[SHORT_INDEX],
    z: r.z[0],
    confidence: r.confidence,
    passes: r.passes,
    seq: r,
});

export const rankMarket = (a: TMarketResult, b: TMarketResult) =>
    Number(b.passes) - Number(a.passes) || b.confidence - a.confidence || b.z - a.z;

/** One full pass over the digits and, when prices are given, Rise/Fall. */
export const analyseMarket = ({
    digits,
    prices,
    families,
    rise_fall_ticks = 1,
}: {
    digits: number[];
    prices?: number[];
    families?: TSeqFamily[];
    /** The Rise/Fall contract's tick duration: each Rise/Fall sample is exit N ticks after entry vs entry. */
    rise_fall_ticks?: number;
}): TMarketReport => {
    const allow = (family: TSeqFamily) => !families || families.includes(family);
    const ranked: TMarketResult[] = [];
    let features: TDigitFeatures | null = null;
    let comp: TComposite | null = null;
    const picks = PICKS.filter(p => allow(p.family));
    if (picks.length && digits.length > MOMENTUM_SPAN) {
        features = analyzeDigits(digits);
        if (features) {
            const c = composite(features, picks);
            comp = c;
            c.ranked.forEach(p => ranked.push(fromPick(p, c)));
        }
    }
    if (allow('risefall') && prices && prices.length > 1)
        analyse({ digits: [], prices, families: ['risefall'], rise_fall_ticks }).ranked.forEach(r =>
            ranked.push(fromSeq(r))
        );
    ranked.sort(rankMarket);
    return {
        samples: digits.length || Math.max(0, (prices?.length ?? 1) - 1),
        ranked,
        best: ranked[0] ?? null,
        features,
        composite: comp,
    };
};

/**
 * Whether a confirmed signal still stands while it waits for its pullback: a digit pick has to stay above the
 * Scanner's Watch bar, a Rise/Fall pick must not turn to exhaustion or lose much of its confidence.
 */
export const stillHolds = (r: TMarketResult) =>
    r.frame ? meetsWatch(r.frame) : !!r.seq && r.seq.pattern !== 'exhaustion' && r.confidence >= SIGNAL_CONFIDENCE - 10;
