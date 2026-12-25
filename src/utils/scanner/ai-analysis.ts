import { MOMENTUM_SPAN } from '@/utils/digit-framework/analysis';
import { REGIME_TEXT } from '@/utils/digit-framework/composite';
import { ROUNDS_TO_CONFIRM, VALIDATION_LAG } from '@/utils/digit-framework/scanner';
import { pullbackPlan } from '@/utils/sequential-analysis/engine';
import { TScanFacts, TScanResult } from './types';

type TAiAnalysis = {
    decision: string;
    watch: string;
    entryTrigger: string;
    reversalWarning: string;
};

// The advice under a Scanner result: what to do, what to keep an eye on, how to enter and when to stop. Built from
// the numbers the analysis found (result.facts: the digit framework's reading for digit contracts, the sequential
// engine's for Rise/Fall), so it says the same as the stage findings above it: the Signal rule, the z bar of the
// pick's family, the last-100 shift, momentum, the regime, and for Matches/Differs the target digit's gap.
// Deterministic text: no model is called.

const signed = (n: number, digits = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`;
const DIGIT_LABEL = /^(MATCHES|DIFFERS) (\d)$/;

/** What keeps a Watch from being a Signal, in the order the Signal rule checks it. */
export const missingForSignal = (f: TScanFacts): string[] => {
    const out: string[] = [];
    if (f.score !== undefined && f.score_bar !== undefined && f.score < f.score_bar)
        out.push(`score ${signed(f.score, 2)} (needs ${signed(f.score_bar, 2)})`);
    if (f.z < f.z_bar) out.push(`z ${signed(f.z)} (needs ${signed(f.z_bar)})`);
    if (f.shift < 0) out.push(`the last ${f.short_window} ticks run against it (${signed(f.shift)} pp)`);
    if (f.regime === 'random' && f.family !== 'matchesdiffers') out.push('the market reads random');
    if (f.pattern && f.family === 'risefall' && !f.passes) out.push(`pattern ${f.pattern}`);
    if (f.passes && !f.validated) out.push(`not yet held ${VALIDATION_LAG} ticks back`);
    if (f.held !== undefined && f.rounds && f.held < ROUNDS_TO_CONFIRM)
        out.push(`passed in ${f.held}/${f.rounds} rounds (needs ${ROUNDS_TO_CONFIRM})`);
    return out;
};

const decisionOf = (r: TScanResult, f: TScanFacts) => {
    const where = `${f.label} on ${r.assetLabel}`;
    const reading = `${f.long_pct.toFixed(1)}% over ${f.ticks} ${f.family === 'risefall' ? `${f.contract_ticks ?? 1}-tick contracts` : 'ticks'} (fair ${
        f.fair_pct
    }%), z ${signed(f.z)} against a bar of ${signed(f.z_bar)}`;
    if (r.quality === 'SIGNAL') {
        const held = f.held !== undefined && f.rounds ? `passed in ${f.held}/${f.rounds} rounds` : 'confirmed';
        return `Signal: ${where}, ${reading}; ${held} and held ${VALIDATION_LAG} ticks back. Enter with a small fixed stake: this is a statistical lean, not a sure thing.`;
    }
    if (r.quality === 'WATCH') {
        const missing = missingForSignal(f);
        return `Watch only: ${where} is close to the Signal rule but not there (${reading}). Missing: ${
            missing.length ? missing.join('; ') : 'confirmation on the next round'
        }. Don't enter yet; scan again.`;
    }
    return `No trade: ${where} is the best pick here but well short of the Signal rule (${reading}).`;
};

const winningDigits = (f: TScanFacts, barrier: number | null) => {
    if (barrier === null) return '';
    return f.label.startsWith('OVER') ? `${barrier + 1}–9` : `0–${barrier - 1}`;
};

const watchOf = (r: TScanResult, f: TScanFacts) => {
    const now = `${f.long_pct.toFixed(1)}% over ${f.ticks}, ${f.short_pct.toFixed(1)}% in the last ${f.short_window}`;
    const digit = DIGIT_LABEL.exec(f.label);
    if (digit) {
        const d = digit[2];
        const gap = f.gap !== undefined ? `, last seen ${f.gap} ticks ago (about 9 is normal)` : '';
        if (digit[1] === 'MATCHES')
            return `Digit ${d} is hot: ${now} (fair 10%)${gap}. It has to keep showing up: a gap well past 9 ticks, or its last-${f.short_window} share back under 10%, means it has cooled.`;
        const share = (n: number) => `${(100 - n).toFixed(1)}%`;
        return `Digit ${d} is cold: it came up in ${share(f.long_pct)} of the last ${f.ticks} ticks and ${share(
            f.short_pct
        )} of the last ${f.short_window} (fair 10%)${gap}. Differs pays little per win, so one hit costs several wins: if its last-${
            f.short_window
        } share climbs back to 10%, stop.`;
    }
    if (f.family === 'risefall') {
        // Each sample is one N-tick contract: its exit tick against its entry tick (a tie loses both sides).
        const n = f.contract_ticks ?? 1;
        const contracts = `${n}-tick contract${f.ticks === 1 ? '' : 's'}`;
        return `${f.label} won ${f.long_pct.toFixed(1)}% of the last ${f.ticks} ${contracts} (exit tick against entry tick) and ${f.short_pct.toFixed(
            1
        )}% of the last ${f.short_window} (fair ${f.fair_pct}%), pattern ${f.pattern ?? 'n/a'}. The recent share has to stay above ${f.fair_pct}%.`;
    }
    const range = f.family === 'overunder' ? ` wins on digits ${winningDigits(f, r.barrier)} and` : '';
    return `${f.label}${range} is at ${now} (fair ${f.fair_pct}%). The lean holds while the last ${
        f.short_window
    } stays at or above the long share and z stays at ${signed(f.z_bar)} or more; a last-${f.short_window} share back under ${
        f.fair_pct
    }% means it is gone.`;
};

const entryOf = (r: TScanResult, f: TScanFacts) => {
    if (f.family === 'matchesdiffers')
        return f.label.startsWith('MATCHES')
            ? 'Entry: Matches needs no pullback, enter while the Signal holds. It wins about 1 tick in 10 even with an edge, so expect long losing runs: keep the stake fixed, no martingale.'
            : 'Entry: Differs needs no pullback, enter while the Signal holds. Keep the stake fixed: a martingale after a Differs loss risks many small wins for one recovery.';
    return `Entry: wait for the double pullback, ${pullbackPlan({
        contract: r.ct,
        barrier: r.barrier,
        label: f.label,
    })}. "Find entry" on this card watches for it. It keeps you from entering at the top of a run.`;
};

const reversalOf = (f: TScanFacts) => {
    if (f.family === 'risefall')
        return `Stop: if the last-${f.short_window} share drops under ${f.fair_pct}% or the pattern turns to Exhaustion, the move is over: stop and re-scan.`;
    const momentum =
        f.momentum !== undefined ? `Momentum ${signed(f.momentum)} pp over the last ${MOMENTUM_SPAN} ticks. ` : '';
    const regime = f.regime ? `Market ${REGIME_TEXT[f.regime]}. ` : '';
    if (f.family === 'matchesdiffers') {
        const fading = f.label.startsWith('MATCHES')
            ? 'If entropy starts loosening (digits spreading out again) the hot digit is fading'
            : 'If entropy starts tightening around this digit it is turning hot';
        return `${momentum}${regime}${fading}: stop and re-scan. Entropy now ${f.entropy ?? 'steady'}.`;
    }
    return `${momentum}${regime}Stop and re-scan if momentum turns negative while the last ${
        f.short_window
    } drops under the long share, or if the market turns random.`;
};

export function buildAiAnalysis(result: TScanResult): TAiAnalysis {
    const f = result.facts;
    if (!f)
        return {
            decision: `${result.quality === 'SIGNAL' ? 'Signal' : result.quality === 'WATCH' ? 'Watch only' : 'No trade'}: ${
                result.dir
            } on ${result.assetLabel}, confidence ${result.score}%.`,
            watch: 'Check the findings above before entering.',
            entryTrigger: 'Entry: wait for a short pullback against the pick, then enter on its side.',
            reversalWarning: 'Stop and re-scan if the pick loses its lead.',
        };
    return {
        decision: decisionOf(result, f),
        watch: watchOf(result, f),
        entryTrigger: entryOf(result, f),
        reversalWarning: reversalOf(f),
    };
}
