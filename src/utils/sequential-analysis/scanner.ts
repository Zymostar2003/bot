// The Scanner's use of the sequential engine: one asset, the contracts it may trade, its ticks → a scored
// result. Validation here means the pick also passes on the ticks as they stood VALIDATION_LAG ticks ago, so a
// signal that only appeared on the last tick or two is not called.

import type { TBotContract } from '@/utils/agent/even-odd-bot';
import type { TScanQuality } from '@/utils/scanner/types';
import { checkDigitPattern, describeDigitPattern, hasDigitPattern, patternConfidence } from './digit-pattern';
import { analyse, PATTERN_NAME, rankResults, SEQ_WINDOWS, TSeqFamily, TSeqResult } from './engine';

const VALIDATION_LAG = 5;
/** Ticks the Scanner needs per asset: the longest window, the validation lag and one for the first move. */
export const SCAN_TICKS = SEQ_WINDOWS[0] + VALIDATION_LAG + 1;
const WATCH_CONFIDENCE = 50;

const FAMILY_OF: Record<TBotContract, TSeqFamily> = {
    DIGITEVEN: 'evenodd',
    DIGITODD: 'evenodd',
    DIGITOVER: 'overunder',
    DIGITUNDER: 'overunder',
    DIGITMATCH: 'matchesdiffers',
    DIGITDIFF: 'matchesdiffers',
    CALL: 'risefall',
    PUT: 'risefall',
};

type TSeqScan = {
    best: TSeqResult;
    validated: boolean;
    quality: TScanQuality;
    reasons: string[];
    /** Decided by the digit-percentage rule (Even/Odd, Over 3/4, Under 6/5) rather than the statistical stages. */
    by_pattern?: boolean;
};

const pp = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;

/** What each stage found, in order, for the result card. */
export const stageFindings = (r: TSeqResult, validated: boolean): string[] => [
    `Distribution: ${r.label} ${SEQ_WINDOWS.map((w, i) => `${w}→${r.shares[i].toFixed(1)}%`).join(' ')} (fair ${Math.round(
        r.fair * 100
    )}%)`,
    `Momentum: ${r.deltas.map(pp).join(' ')} pp, ${r.rising_steps}/${r.deltas.length} rising`,
    `Correlation: above fair in ${r.edge_windows}/${SEQ_WINDOWS.length} windows, r=${r.correlation.toFixed(
        2
    )}, long edge ${pp(r.long_edge)} pp, recent ${pp(r.recent_edge)} pp`,
    `Pattern: ${PATTERN_NAME[r.pattern]}, confidence ${r.confidence}%`,
    `Validation: ${
        r.passes ? (validated ? `held ${VALIDATION_LAG} ticks ago too` : 'new, not yet held') : 'criteria not met'
    }`,
];

/**
 * `rise_fall_ticks`: the bot's tick duration N. A Rise/Fall sample is one N-tick contract (entry T0, exit TN), as the
 * bot will trade it, never the last tick against the one before it. Digit samples don't depend on it.
 */
export const scanTicks = (
    ticks: { price: number; digit: number }[],
    contracts: TBotContract[],
    { rise_fall_ticks = 1 }: { rise_fall_ticks?: number } = {}
): TSeqScan | null => {
    if (!contracts.length || ticks.length < SEQ_WINDOWS[0] + 1) return null;
    const families = [...new Set(contracts.map(c => FAMILY_OF[c]))];
    const has_digits = families.some(f => f !== 'risefall');
    const run = (list: typeof ticks) =>
        analyse({
            digits: has_digits ? list.map(t => t.digit) : [],
            prices: families.includes('risefall') ? list.map(t => t.price) : undefined,
            families,
            rise_fall_ticks,
        }).ranked.filter(r => contracts.includes(r.contract));

    // Even/Odd, Over 3/4 and Under 6/5 follow the digit-percentage rule alone, on the last 1000 ticks: a Signal
    // when it holds, nothing when it doesn't. The Scanner offers no other Over/Under barriers. Matches/Differs and
    // Rise/Fall keep the statistical stages and their validation.
    const digits = ticks.map(t => t.digit);
    const patterns = new Map<string, ReturnType<typeof checkDigitPattern>>();
    const ranked = run(ticks)
        .filter(r => r.family !== 'overunder' || hasDigitPattern(r))
        .map(r => {
            if (!hasDigitPattern(r)) return r;
            const check = checkDigitPattern(r, digits);
            patterns.set(r.label, check);
            return { ...r, passes: check.met, confidence: check.met ? patternConfidence(check) : r.confidence };
        })
        .sort(rankResults);
    const best = ranked[0];
    if (!best) return null;
    const pattern = patterns.get(best.label);
    if (pattern) {
        const reasons = [describeDigitPattern(best.label, pattern), ...stageFindings(best, pattern.met).slice(0, 4)];
        return {
            best,
            validated: pattern.met,
            quality: pattern.met ? 'SIGNAL' : 'REJECT',
            reasons,
            by_pattern: true,
        };
    }
    let validated = false;
    if (best.passes && ticks.length > SEQ_WINDOWS[0] + VALIDATION_LAG) {
        const earlier = run(ticks.slice(0, -VALIDATION_LAG)).find(r => r.label === best.label);
        validated = !!earlier?.passes;
    }
    const is_trend = best.pattern === 'accelerating' || best.pattern === 'sustained';
    const quality: TScanQuality =
        best.passes && validated
            ? 'SIGNAL'
            : best.passes || (is_trend && best.confidence >= WATCH_CONFIDENCE)
              ? 'WATCH'
              : 'REJECT';
    return { best, validated, quality, reasons: stageFindings(best, validated) };
};
/** Rounds the same pick must pass in before the Scanner calls it a Signal. */
const ROUNDS_TO_CONFIRM = 2;

/**
 * One market's result over every round of a scan: the last round's pick, scored by how it did across the
 * rounds. A Signal in the last round that did not also pass in ROUNDS_TO_CONFIRM rounds is only a Watch, unless
 * the digit-percentage rule made it.
 */
export const combineRounds = (rounds: (TSeqScan | null)[]): (TSeqScan & { held: number }) | null => {
    const final = [...rounds].reverse().find(Boolean) ?? null;
    if (!final) return null;
    const label = final.best.label;
    const same = rounds.filter((r): r is TSeqScan => !!r && r.best.label === label);
    const held = same.filter(r => r.best.passes).length;
    const confidence = Math.round(same.reduce((sum, r) => sum + r.best.confidence, 0) / same.length);
    // A digit-rule pick stands on the last round's 1000 ticks; the others must also hold across rounds.
    const quality: TScanQuality =
        final.quality === 'SIGNAL' && !final.by_pattern && held < ROUNDS_TO_CONFIRM ? 'WATCH' : final.quality;
    return {
        ...final,
        best: { ...final.best, confidence },
        quality,
        held,
        reasons: [...final.reasons, `Consistency: ${label} passed in ${held}/${rounds.length} rounds`],
    };
};
