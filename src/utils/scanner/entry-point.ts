import { CONFIRM_SAMPLES, pullbackLength, SECOND_PULLBACK } from '@/utils/sequential-analysis/engine';
import { TContractType, TFullHistoryTick } from './types';

// ═══════════════════════════════════════════════════════════════════════════
// FIND ENTRY POINT — pullback + confirmation entry-timing engine.
// Faithful port of the reference's Entry Point Engine (reference/index-335-black-bars.html,
// lines 21081-21324: _scIsPullback/_scIsConfirm/_scEntryDigit/_scEntryDesc), deferred out of
// the original Scanner port (see ai-analysis.ts's and scoring.ts's "Find Entry Point" advisory
// copy, which already referenced this as a feature to build later).
//
// Rationale (reference lines 21082-21098): applying a scan result the moment it's found can
// catch a run mid-move — the reference's own scoring already rewards momentum/streaks, so a
// signal is often strongest right as it's about to mean-revert. Instead of firing immediately,
// this watches live ticks for a genuine counter-move (pullback) against the predicted
// direction, then waits for the single statistically strongest "entry digit" to confirm before
// signalling ready — a real accuracy improvement over apply-at-scan-time, not just cosmetic.
// ═══════════════════════════════════════════════════════════════════════════

function barrierFromDir(dir: string): number {
    const match = dir.match(/\d+/);
    return match ? parseInt(match[0], 10) : 4;
}

// Faithful port of _scIsPullback (reference lines 21245-21276) — true when `tick` moves
// AGAINST the result's predicted direction (a counter-move worth waiting out before entering).
export function isPullbackTick(tick: TFullHistoryTick, ct: TContractType, dir: string): boolean {
    switch (ct) {
        case 'DIGITEVEN':
            return tick.digit % 2 !== 0;
        case 'DIGITODD':
            return tick.digit % 2 === 0;
        case 'CALL':
            return tick.diff < 0;
        case 'PUT':
            return tick.diff >= 0;
        case 'DIGITOVER':
            return tick.digit <= barrierFromDir(dir);
        case 'DIGITUNDER':
            // Under 7 loses on 7, 8 and 9: the barrier digit is a pullback tick too.
            return tick.digit >= barrierFromDir(dir);
        case 'DIGITMATCH':
            return tick.digit !== barrierFromDir(dir);
        case 'DIGITDIFF':
            return tick.digit === barrierFromDir(dir);
        default:
            return false;
    }
}

// Faithful port of _scIsConfirm (reference lines 21279-21310) — true when `tick` resumes the
// predicted direction after a pullback. `pullbacks` is the running pullback count so far,
// matching the reference's own MATCH/DIFF minimum-pullback gates (>=3 / >=4).
export function isConfirmTick(tick: TFullHistoryTick, ct: TContractType, dir: string, pullbacks: number): boolean {
    switch (ct) {
        case 'DIGITEVEN':
            return tick.digit % 2 === 0;
        case 'DIGITODD':
            return tick.digit % 2 !== 0;
        case 'CALL':
            return tick.diff >= 0;
        case 'PUT':
            return tick.diff < 0;
        case 'DIGITOVER':
            return tick.digit > barrierFromDir(dir);
        case 'DIGITUNDER':
            return tick.digit < barrierFromDir(dir);
        case 'DIGITMATCH':
            return tick.digit === barrierFromDir(dir) && pullbacks >= 3;
        case 'DIGITDIFF':
            return tick.digit !== barrierFromDir(dir) && pullbacks >= 4;
        default:
            return false;
    }
}

// What the entry watch waits for: the double pullback (sequential-analysis/engine, pullbackStep). The first
// pullback is 2 in a row for Over 0/1/2 and Under 9/8/7, 3 for the rest; then 2 on the signal's side and 2 against
// again. Matches/Differs skip the watch.
const AGAINST: Partial<Record<TContractType, (b: number) => string>> = {
    DIGITEVEN: () => 'ODD digits',
    DIGITODD: () => 'EVEN digits',
    CALL: () => 'FALL ticks (dip)',
    PUT: () => 'RISE ticks (bounce)',
    DIGITOVER: b => `digits ≤ ${b} (dip under)`,
    DIGITUNDER: b => `digits ≥ ${b} (spike over)`,
};

export function entryWatchDescription(ct: TContractType, barrier: number | null = null): string {
    const against = AGAINST[ct];
    const length = pullbackLength({ contract: ct, barrier });
    if (!against || !length) return 'No pullback needed: entering at once';
    return `Double pullback: ${length} ${against(barrier ?? 0)} in a row, ${CONFIRM_SAMPLES} on the target side, then ${SECOND_PULLBACK} against again, then entering`;
}
export const MAX_WAIT_TICKS = 150;
