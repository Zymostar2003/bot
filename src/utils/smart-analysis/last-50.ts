import { TFullHistoryTick } from '@/utils/signal-engine/types';
import { TLast50Stats, TSaContractType } from './types';

const WINDOW_SIZE = 50;
const DEFAULT_BARRIER = 4;

// Faithful port of saUpdateStats' rolling-window win/loss classification and left/right
// percentage readout (reference: index-335-black-bars.html, lines 11343-11409).
//
// Deliberately NOT ported: the reference's repeat-run alternating dot color
// (node-repeat-A/node-repeat-B, driven by the `rs`/`ct`/`lrd` bookkeeping at lines
// 11355-11369) — a decorative "sequence of same-digit repeats" indicator layered on top of
// this win/loss classification for the matches_differs tab specifically. It doesn't affect
// the win/loss percentages and DigitStrip's `getDotStyle(tick)` callback (keyed by tick, no
// index) can't reconstruct the reference's sequential ct-toggle state anyway without
// modifying that shared component, so every node here is styled purely by whether it matches
// the "winning" side for the active contract type.
//
// Rise/Fall is scored the way Deriv settles an N-tick contract (utils/rise-fall/settlement.ts), not tick by tick:
// each node is one contract, its exit tick TN against its entry tick T0 = the tick N before it. The contracts don't
// overlap and the newest ends on the latest tick. A tie (exit = entry) loses both Rise and Fall, so it is marked "="
// and counts for neither side; the two percentages then add up to less than 100. `tickCount` is the bot's tick
// duration N (1 = each tick against the one before it). Digit contracts read each tick's last digit, whatever N is.
export function buildLast50Stats(
    fullHistory: TFullHistoryTick[],
    contractType: TSaContractType,
    activeBarrier: number | null,
    tickCount = 1
): TLast50Stats | null {
    if (!fullHistory.length) return null;
    if (contractType === 'rise_fall') return buildRiseFallStats(fullHistory, tickCount);

    const window = fullHistory.slice(-WINDOW_SIZE);
    const barrier = activeBarrier ?? DEFAULT_BARRIER;

    let leftLabel = 'EVEN';
    let rightLabel = 'ODD';
    if (contractType === 'even_odd') {
        leftLabel = 'EVEN';
        rightLabel = 'ODD';
    } else if (contractType === 'over_under') {
        leftLabel = 'OVER';
        rightLabel = 'UNDER';
    } else if (contractType === 'matches_differs') {
        leftLabel = 'MATCH';
        rightLabel = 'DIFF';
    }

    let winCount = 0;
    const nodes = window.map(tick => {
        let label: string;
        let variant: TLast50Stats['nodes'][number]['variant'];
        if (contractType === 'matches_differs') {
            label = String(tick.digit);
            variant = activeBarrier === null ? 'neutral' : tick.digit === activeBarrier ? 'win' : 'lose';
        } else if (contractType === 'over_under') {
            const is_over = tick.digit > barrier;
            label = is_over ? 'O' : 'U';
            variant = is_over ? 'win' : 'lose';
        } else if (contractType === 'even_odd') {
            const is_even = tick.digit % 2 === 0;
            label = is_even ? 'E' : 'O';
            variant = is_even ? 'win' : 'lose';
        } else {
            // Rise/Fall is handled by buildRiseFallStats; nothing else reaches here.
            label = '';
            variant = 'neutral';
        }
        if (variant === 'win') winCount++;
        return { tick, label, variant };
    });

    const leftPct = Math.round((winCount / window.length) * 100);
    const rightPct = 100 - leftPct;

    return { left_label: leftLabel, left_pct: leftPct, right_label: rightLabel, right_pct: rightPct, nodes };
}

// Rise/Fall: the last WINDOW_SIZE N-tick contracts (see above). Null until one whole contract is in the history.
function buildRiseFallStats(fullHistory: TFullHistoryTick[], tickCount: number): TLast50Stats | null {
    const n = Math.max(1, Math.floor(tickCount) || 1);
    const exits: number[] = [];
    for (let exit = fullHistory.length - 1; exit - n >= 0 && exits.length < WINDOW_SIZE; exit -= n) exits.push(exit);
    if (!exits.length) return null;
    exits.reverse();

    let rises = 0;
    let falls = 0;
    const nodes = exits.map(exit => {
        const tick = fullHistory[exit];
        const move = Math.sign(tick.price - fullHistory[exit - n].price);
        if (move > 0) rises++;
        if (move < 0) falls++;
        const node: TLast50Stats['nodes'][number] = {
            tick,
            label: move > 0 ? 'R' : move < 0 ? 'F' : '=',
            variant: move > 0 ? 'win' : move < 0 ? 'lose' : 'neutral',
        };
        return node;
    });
    const pct = (count: number) => Math.round((count / nodes.length) * 100);
    return {
        left_label: 'RISE',
        left_pct: pct(rises),
        right_label: 'FALL',
        right_pct: pct(falls),
        nodes,
        tick_count: n,
    };
}
