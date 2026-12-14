// The Scanner's digit-percentage rule for Even/Odd, Over 3/4 and Under 6/5, which alone decides their signals.
// Over the last 1000 ticks (the percentages the Scanner's live digit grid shows), two of the digits that win the
// contract must sit at 11.2%-11.6% and two others at 9.2%-9.6%. Digits spread like that tend to pull the cursor
// back to the winning side after a pullback, which the Scanner's entry watch then waits for before trading.

import type { TSeqCandidate } from './engine';
import { winsDigit } from './engine';

export const PATTERN_TICKS = 1000;
export const HIGH_BAND = [11.2, 11.6] as const;
export const LOW_BAND = [9.2, 9.6] as const;
/** How many winning digits must sit in each band. */
export const BAND_COUNT = 2;

// Percentages are counts over 1000 ticks, so they land on 0.1 steps; the margin keeps 11.6 inside 11.6.
const EPSILON = 1e-6;
const inBand = (pct: number, [lo, hi]: readonly [number, number]) => pct >= lo - EPSILON && pct <= hi + EPSILON;

/** Whether the rule applies to this contract: Even, Odd, Over 3, Over 4, Under 6 and Under 5. */
export const hasDigitPattern = ({ contract, barrier }: Pick<TSeqCandidate, 'contract' | 'barrier'>): boolean => {
    if (contract === 'DIGITEVEN' || contract === 'DIGITODD') return true;
    if (contract === 'DIGITOVER') return barrier === 3 || barrier === 4;
    if (contract === 'DIGITUNDER') return barrier === 5 || barrier === 6;
    return false;
};

export type TDigitPatternCheck = {
    met: boolean;
    /** Winning digits in the 11.2%-11.6% band. */
    high: number[];
    /** Winning digits in the 9.2%-9.6% band. */
    low: number[];
    pcts: number[];
};

/** Digit percentages (index = digit) over the last PATTERN_TICKS digits. */
export const digitPercentages = (digits: number[]): number[] => {
    const sample = digits.slice(-PATTERN_TICKS);
    const counts = Array(10).fill(0);
    sample.forEach(d => counts[d]++);
    return counts.map(c => (sample.length ? (c / sample.length) * 100 : 0));
};

export const checkDigitPattern = (
    candidate: Pick<TSeqCandidate, 'contract' | 'barrier'>,
    digits: number[]
): TDigitPatternCheck => {
    const pcts = digitPercentages(digits);
    const winning = pcts.map((_, d) => d).filter(d => winsDigit(candidate, d));
    const high = winning.filter(d => inBand(pcts[d], HIGH_BAND));
    const low = winning.filter(d => inBand(pcts[d], LOW_BAND));
    const met = digits.length >= PATTERN_TICKS && high.length >= BAND_COUNT && low.length >= BAND_COUNT;
    return { met, high, low, pcts };
};

/** Confidence for a pick the rule made: 80, plus 5 for each winning digit beyond the two in each band. */
export const patternConfidence = (check: TDigitPatternCheck): number =>
    Math.min(95, 80 + 5 * (check.high.length + check.low.length - 2 * BAND_COUNT));

const show = (check: TDigitPatternCheck, list: number[]) =>
    list.length ? list.map(d => `${d}=${check.pcts[d].toFixed(1)}%`).join(', ') : 'none';

/** One line for the result card. */
export const describeDigitPattern = (label: string, check: TDigitPatternCheck): string =>
    `Digit pattern (${label}): ${check.met ? 'met' : 'not met'}, 11.2-11.6% ${show(check, check.high)}; ` +
    `9.2-9.6% ${show(check, check.low)} (need ${BAND_COUNT} in each)`;
