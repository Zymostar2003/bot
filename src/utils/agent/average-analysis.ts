// "Av" (average) analysis for the Agent tab.
//
// Each digit's share is averaged over the rolling windows (1000, 500, 300, 100 and 50 ticks), so
// long and short windows count equally. From those averages, each digit contract gets its best
// candidate and how far its chance is above the fair (purely random) chance:
//
//  - Even/Odd: the side whose digits add up to more. Fair chance 50%.
//  - Over/Under: Over 1-4 or Under 5-8, whichever is furthest above fair. Over b wins on digits
//    above b (fair (9 - b) × 10%), Under b on digits below b (fair b × 10%).
//  - Matches/Differs: Differs on the rarest digit or Matches on the most frequent one, whichever
//    is further from the fair 10%.
//
// A candidate becomes a signal only when all of these hold:
//  1. its edge on the averages reaches MIN_EDGE percentage points;
//  2. it is aligned: the same pick (contract and barrier) is above its fair chance in every
//     single window too, not just on the average;
//  3. it is confirmed: steps 1-2 have held for the same pick on CONFIRM_TICKS ticks in a row
//     (see nextStreaks), so one lucky tick can't trigger it.
// These are statistics of past ticks, not a promise about the next one.

import type { TDigitContract } from './even-odd-bot';

export type TDigitGroup = 'evenodd' | 'overunder' | 'matchesdiffers';

export type TAverageSignal = {
    group: TDigitGroup;
    contract: TDigitContract;
    /** The digit for Over/Under and Matches/Differs; null for Even/Odd. */
    barrier: number | null;
    /** Chance of winning (%) by the averages. */
    chance: number;
    /** Chance minus the fair chance, in percentage points. */
    edge: number;
    /** The same pick's edge in each window, in the order the windows were given. */
    window_edges: number[];
    /** Above its fair chance in every window. */
    is_aligned: boolean;
    /** Edge on the averages reaches MIN_EDGE and is aligned (still needs confirming). */
    is_signal: boolean;
};

export type TStreak = { key: string; count: number };
export type TStreaks = Partial<Record<TDigitGroup, TStreak>>;

export const MIN_EDGE: Record<TDigitGroup, number> = { evenodd: 2, overunder: 2.5, matchesdiffers: 2 };
// Ticks in a row a signal must hold before it is confirmed.
export const CONFIRM_TICKS = 10;

const OVER_BARRIERS = [1, 2, 3, 4];
const UNDER_BARRIERS = [5, 6, 7, 8];

const round1 = (n: number) => Math.round(n * 10) / 10;

// Each digit's share averaged over the given windows' shares.
export const averagePcts = (window_pcts: number[][]): number[] => {
    if (!window_pcts.length) return new Array(10).fill(0);
    return Array.from(
        { length: 10 },
        (_, d) => window_pcts.reduce((sum, pcts) => sum + (pcts[d] ?? 0), 0) / window_pcts.length
    );
};

const sumOf = (avg: number[], digits: number[]) => digits.reduce((s, d) => s + avg[d], 0);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// Chance (%) of a pick and its fair chance, from one set of digit shares.
export const pickChance = (pcts: number[], contract: TDigitContract, barrier: number | null) => {
    const b = barrier ?? 0;
    switch (contract) {
        case 'DIGITEVEN':
            return { chance: sumOf(pcts, [0, 2, 4, 6, 8]), fair: 50 };
        case 'DIGITODD':
            return { chance: sumOf(pcts, [1, 3, 5, 7, 9]), fair: 50 };
        case 'DIGITOVER':
            return { chance: sumOf(pcts, range(b + 1, 9)), fair: (9 - b) * 10 };
        case 'DIGITUNDER':
            return { chance: sumOf(pcts, range(0, b - 1)), fair: b * 10 };
        case 'DIGITMATCH':
            return { chance: pcts[b] ?? 0, fair: 10 };
        case 'DIGITDIFF':
        default:
            return { chance: 100 - (pcts[b] ?? 0), fair: 90 };
    }
};

const finish = (s: Pick<TAverageSignal, 'group' | 'contract' | 'barrier' | 'chance' | 'edge'>): TAverageSignal => ({
    ...s,
    chance: round1(s.chance),
    edge: round1(s.edge),
    window_edges: [],
    is_aligned: true,
    is_signal: s.edge >= MIN_EDGE[s.group],
});

// Checks a pick against every window: aligned when it beats its fair chance in each one.
export const withAlignment = (signal: TAverageSignal, window_pcts: number[][]): TAverageSignal => {
    const window_edges = window_pcts.map(pcts => {
        const { chance, fair } = pickChance(pcts, signal.contract, signal.barrier);
        return round1(chance - fair);
    });
    const is_aligned = window_edges.length > 0 && window_edges.every(e => e > 0);
    return { ...signal, window_edges, is_aligned, is_signal: signal.edge >= MIN_EDGE[signal.group] && is_aligned };
};

export const analyseEvenOdd = (avg: number[]): TAverageSignal => {
    const even = sumOf(avg, [0, 2, 4, 6, 8]);
    const odd = sumOf(avg, [1, 3, 5, 7, 9]);
    const is_even = even >= odd;
    const chance = is_even ? even : odd;
    return finish({
        group: 'evenodd',
        contract: is_even ? 'DIGITEVEN' : 'DIGITODD',
        barrier: null,
        chance,
        edge: chance - 50,
    });
};

export const analyseOverUnder = (avg: number[]): TAverageSignal => {
    const candidates = [
        ...OVER_BARRIERS.map(b => ({
            contract: 'DIGITOVER' as const,
            barrier: b,
            chance: sumOf(avg, range(b + 1, 9)),
            fair: (9 - b) * 10,
        })),
        ...UNDER_BARRIERS.map(b => ({
            contract: 'DIGITUNDER' as const,
            barrier: b,
            chance: sumOf(avg, range(0, b - 1)),
            fair: b * 10,
        })),
    ];
    const best = candidates.reduce((a, c) => (c.chance - c.fair > a.chance - a.fair ? c : a));
    return finish({
        group: 'overunder',
        contract: best.contract,
        barrier: best.barrier,
        chance: best.chance,
        edge: best.chance - best.fair,
    });
};

export const analyseMatchesDiffers = (avg: number[]): TAverageSignal => {
    let hot = 0;
    let cold = 0;
    avg.forEach((p, d) => {
        if (p > avg[hot]) hot = d;
        if (p < avg[cold]) cold = d;
    });
    const match_edge = avg[hot] - 10;
    const diff_edge = 10 - avg[cold];
    if (match_edge > diff_edge) {
        return finish({
            group: 'matchesdiffers',
            contract: 'DIGITMATCH',
            barrier: hot,
            chance: avg[hot],
            edge: match_edge,
        });
    }
    return finish({
        group: 'matchesdiffers',
        contract: 'DIGITDIFF',
        barrier: cold,
        chance: 100 - avg[cold],
        edge: diff_edge,
    });
};

export const analyseAverages = (avg: number[]): TAverageSignal[] => [
    analyseEvenOdd(avg),
    analyseOverUnder(avg),
    analyseMatchesDiffers(avg),
];

// The full Av analysis: picks from the averages of `window_pcts`, each checked against every window.
export const analyseWindows = (window_pcts: number[][]): TAverageSignal[] =>
    analyseAverages(averagePcts(window_pcts)).map(s => withAlignment(s, window_pcts));

export const pickKey = (s: Pick<TAverageSignal, 'contract' | 'barrier'>) => `${s.contract}:${s.barrier ?? ''}`;

// One step of the confirmation count, run once per new tick: a group's count grows while the same
// pick stays a signal, restarts at 1 when the pick changes, and drops to 0 when there's no signal.
export const nextStreaks = (prev: TStreaks, signals: TAverageSignal[]): TStreaks => {
    const next: TStreaks = {};
    signals.forEach(s => {
        const key = pickKey(s);
        const before = prev[s.group];
        if (!s.is_signal) next[s.group] = { key, count: 0 };
        else next[s.group] = { key, count: before?.key === key && before.count > 0 ? before.count + 1 : 1 };
    });
    return next;
};

export const isConfirmed = (s: TAverageSignal, streaks: TStreaks) => {
    const streak = streaks[s.group];
    return s.is_signal && !!streak && streak.key === pickKey(s) && streak.count >= CONFIRM_TICKS;
};

export const CONTRACT_LABEL: Record<TDigitContract, string> = {
    DIGITEVEN: 'Even',
    DIGITODD: 'Odd',
    DIGITOVER: 'Over',
    DIGITUNDER: 'Under',
    DIGITMATCH: 'Matches',
    DIGITDIFF: 'Differs',
};

// "Even", "Over 3", "Differs 4".
export const signalText = (s: Pick<TAverageSignal, 'contract' | 'barrier'>) =>
    s.barrier === null ? CONTRACT_LABEL[s.contract] : `${CONTRACT_LABEL[s.contract]} ${s.barrier}`;
