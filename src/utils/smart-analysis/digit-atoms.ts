import { nTickHistory } from '@/utils/rise-fall/settlement';
import { TFullHistoryTick } from '@/utils/signal-engine/types';
import { TSaContractType } from './types';

// "Digit atoms": the last 1000 ticks read like a chemistry picture. Every side of a contract (each digit,
// Even and Odd, Over and Under, Rise and Fall) is an atom. Its fair share of ticks is its neutral state.
//  - charge: ticks it holds above (+) or below (−) its fair share over the whole window, the electrons it
//    has gained from, or lost to, the other sides;
//  - flow: whether it is gaining or losing right now, its share in the latest ticks against the ticks
//    before them, as a z-score, so that only a shift bigger than noise counts.
// The page also scores the reading on the same 1000 ticks (see checkAtomFlow): Deriv's digits are random,
// so the check is what says whether "gaining" has meant anything on this market.

export const ATOM_WINDOW = 1000;
export const ATOM_RECENT = 100;
// |z| at which a side counts as gaining or losing rather than stable.
const ATOM_FLOW_Z = 1;
// The check: how far ahead a reading is scored.
const ATOM_CHECK_AHEAD = 25;
// Fewer flagged readings than this and the check says it cannot judge yet.
export const ATOM_CHECK_MIN_SAMPLES = 30;

type TAtomSide = {
    key: string;
    label: string;
    // Fair share of ticks, 0–1.
    fair: number;
    has: (tick: TFullHistoryTick) => boolean;
};

export type TAtomState = 'gaining' | 'losing' | 'stable';

export type TAtom = {
    key: string;
    label: string;
    fair: number;
    // Share over the whole window and over the latest ATOM_RECENT ticks, 0–1.
    share: number;
    recent_share: number;
    // Ticks held above (+) or below (−) the fair share over the window: electrons gained or lost.
    charge: number;
    // Ticks it had in the latest ATOM_RECENT, against fair × ATOM_RECENT.
    recent_count: number;
    flow_z: number;
    state: TAtomState;
};

export type TAtomReading = {
    ticks: number;
    atoms: TAtom[];
    // Strongest gainer and strongest loser, when any side is moving beyond noise.
    taker?: TAtom;
    giver?: TAtom;
    // Up to REACTION_SIZE sides gaining (losing) share, the fastest first: the giving and taking digits named
    // under the Digits grid. Their flow is only past ticks; it says nothing sure about the next tick.
    takers: TAtom[];
    givers: TAtom[];
};

export const REACTION_SIZE = 3;

export type TAtomCheck = {
    // Readings that flagged a side as gaining (losing), and how often it then went on to beat (miss) its
    // fair share over the next ATOM_CHECK_AHEAD ticks.
    gaining: { samples: number; held: number; chance: number };
    losing: { samples: number; held: number; chance: number };
};

const DIGITS = Array.from({ length: 10 }, (_, i) => i);

/**
 * The history a contract's sides are read from. Rise/Fall: one entry per N-tick contract (exit TN against entry
 * T0, nTickHistory), as the bot trades it, not each tick against the one before it. Digit contracts: every tick.
 */
export const contractHistory = (
    history: TFullHistoryTick[],
    contract_type: TSaContractType | 'digits',
    rise_fall_ticks = 1
): TFullHistoryTick[] => (contract_type === 'rise_fall' ? nTickHistory(history, rise_fall_ticks) : history);

export const atomSides = (contract_type: TSaContractType | 'digits', barrier: number | null): TAtomSide[] => {
    if (contract_type === 'even_odd') {
        return [
            { key: 'even', label: 'Even', fair: 0.5, has: t => t.digit % 2 === 0 },
            { key: 'odd', label: 'Odd', fair: 0.5, has: t => t.digit % 2 === 1 },
        ];
    }
    if (contract_type === 'over_under') {
        const b = barrier ?? 4;
        // The barrier digit itself is neither over nor under, so the two fair shares add up to 0.9.
        return [
            { key: 'over', label: `Over ${b}`, fair: (9 - b) / 10, has: t => t.digit > b },
            { key: 'under', label: `Under ${b}`, fair: b / 10, has: t => t.digit < b },
        ];
    }
    if (contract_type === 'matches_differs' && barrier !== null) {
        return [
            { key: 'match', label: `Match ${barrier}`, fair: 0.1, has: t => t.digit === barrier },
            { key: 'differ', label: `Differ ${barrier}`, fair: 0.9, has: t => t.digit !== barrier },
        ];
    }
    if (contract_type === 'rise_fall') {
        return [
            { key: 'rise', label: 'Rise', fair: 0.5, has: t => t.diff > 0 },
            { key: 'fall', label: 'Fall', fair: 0.5, has: t => t.diff < 0 },
        ];
    }
    return DIGITS.map(d => ({ key: String(d), label: String(d), fair: 0.1, has: t => t.digit === d }));
};

const count = (ticks: TFullHistoryTick[], side: TAtomSide) => ticks.reduce((n, t) => n + (side.has(t) ? 1 : 0), 0);

// z of the recent share against the earlier one (two-proportion test on the pooled share).
const flowZ = (recent: number, n_recent: number, earlier: number, n_earlier: number) => {
    if (!n_recent || !n_earlier) return 0;
    const pooled = (recent + earlier) / (n_recent + n_earlier);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / n_recent + 1 / n_earlier));
    return se > 0 ? (recent / n_recent - earlier / n_earlier) / se : 0;
};

const stateOf = (z: number): TAtomState => (z >= ATOM_FLOW_Z ? 'gaining' : z <= -ATOM_FLOW_Z ? 'losing' : 'stable');

export const readAtoms = (history: TFullHistoryTick[], sides: TAtomSide[], recent = ATOM_RECENT): TAtomReading => {
    const window = history.slice(-ATOM_WINDOW);
    const n = window.length;
    const n_recent = Math.min(recent, Math.floor(n / 2));
    const latest = window.slice(n - n_recent);
    const earlier = window.slice(0, n - n_recent);

    const atoms = sides.map(side => {
        const total = count(window, side);
        const recent_count = count(latest, side);
        const flow_z = flowZ(recent_count, n_recent, total - recent_count, earlier.length);
        return {
            key: side.key,
            label: side.label,
            fair: side.fair,
            share: n ? total / n : 0,
            recent_share: n_recent ? recent_count / n_recent : 0,
            charge: Math.round(total - side.fair * n),
            recent_count,
            flow_z,
            state: stateOf(flow_z),
        };
    });

    const by_flow = [...atoms].sort((a, b) => b.flow_z - a.flow_z);
    const top = by_flow[0];
    const bottom = by_flow[by_flow.length - 1];
    return {
        ticks: n,
        atoms,
        taker: top?.state === 'gaining' ? top : undefined,
        giver: bottom?.state === 'losing' ? bottom : undefined,
        takers: by_flow.filter(a => a.flow_z > 0).slice(0, REACTION_SIZE),
        givers: [...by_flow]
            .reverse()
            .filter(a => a.flow_z < 0)
            .slice(0, REACTION_SIZE),
    };
};

// Walks through the history: at each point it reads every side's flow from the ticks before it, then looks
// at the next ATOM_CHECK_AHEAD ticks. A gaining side "held" if it then beat its fair share, a losing side if
// it then fell short. `chance` is how often any side beat (fell short of) its fair share over the same
// stretches whatever its flow, the rate to compare against. The stretches scored do not overlap (step =
// ahead), so one lucky run is not counted several times.
export const checkAtomFlow = (
    history: TFullHistoryTick[],
    sides: TAtomSide[],
    {
        recent = ATOM_RECENT,
        ahead = ATOM_CHECK_AHEAD,
        min_earlier = 200,
        step = ahead,
    }: { recent?: number; ahead?: number; min_earlier?: number; step?: number } = {}
): TAtomCheck => {
    const ticks = history.slice(-ATOM_WINDOW);
    const hits = sides.map(side => ticks.map(t => (side.has(t) ? 1 : 0)));
    const sums = hits.map(h => h.reduce<number[]>((acc, v, i) => (acc.push((acc[i] ?? 0) + v), acc), [0]));
    const between = (s: number, from: number, to: number) => sums[s][to] - sums[s][from];

    const result: TAtomCheck = {
        gaining: { samples: 0, held: 0, chance: 0 },
        losing: { samples: 0, held: 0, chance: 0 },
    };
    let base = 0;
    let base_above = 0;
    let base_below = 0;

    for (let t = recent + min_earlier; t + ahead <= ticks.length; t += step) {
        sides.forEach((side, s) => {
            const z = flowZ(between(s, t - recent, t), recent, between(s, 0, t - recent), t - recent);
            const next = between(s, t, t + ahead);
            const above = next > side.fair * ahead;
            const below = next < side.fair * ahead;
            base++;
            if (above) base_above++;
            if (below) base_below++;
            const state = stateOf(z);
            if (state === 'gaining') {
                result.gaining.samples++;
                if (above) result.gaining.held++;
            } else if (state === 'losing') {
                result.losing.samples++;
                if (below) result.losing.held++;
            }
        });
    }
    result.gaining.chance = base ? base_above / base : 0;
    result.losing.chance = base ? base_below / base : 0;
    return result;
};

// Digit signal: when at least DIGIT_SIGNAL_MIN digits are gaining at once and they gather on one side of an
// Even/Odd or Over/Under contract (more gaining digits there than on the other side), that side is signalled.
// The barrier digit of Over/Under is on neither side.
export const DIGIT_SIGNAL_MIN = 3;

const DIGIT_SIDES = atomSides('digits', null);

// Digits gaining right now: the green ones in the Atoms view.
export const gainingDigits = (digit_atoms: TAtom[]) =>
    digit_atoms.filter(a => a.state === 'gaining').map(a => Number(a.key));

type TDigitSignal = {
    key: string;
    label: string;
    // The gaining digits on the signalled side.
    digits: number[];
};

export const digitSignal = (
    digit_atoms: TAtom[],
    contract_type: TSaContractType | 'digits',
    barrier: number | null
): TDigitSignal | null => {
    const gaining = gainingDigits(digit_atoms);
    let groups: TDigitSignal[];
    if (contract_type === 'even_odd') {
        groups = [
            { key: 'even', label: 'Even', digits: gaining.filter(d => d % 2 === 0) },
            { key: 'odd', label: 'Odd', digits: gaining.filter(d => d % 2 === 1) },
        ];
    } else if (contract_type === 'over_under') {
        const b = barrier ?? 4;
        groups = [
            { key: 'over', label: `Over ${b}`, digits: gaining.filter(d => d > b) },
            { key: 'under', label: `Under ${b}`, digits: gaining.filter(d => d < b) },
        ];
    } else {
        return null;
    }
    const [first, second] = [...groups].sort((x, y) => y.digits.length - x.digits.length);
    return first.digits.length >= DIGIT_SIGNAL_MIN && first.digits.length > second.digits.length ? first : null;
};

// ── Warnings: how close the digits are to turning green ──
// Nothing here predicts a tick: it works out what the next tick(s) would do if they landed on a given digit, by
// reading the history with those ticks added, exactly as the Atoms view would read it then.

// Hits in a row a grey digit needs to turn green; above this it is not shown.
const HITS_TO_GREEN_MAX = 3;

const withNext = (history: TFullHistoryTick[], digits: number[]): TFullHistoryTick[] => [
    ...history.slice(-ATOM_WINDOW),
    ...digits.map(digit => ({ price: 0, digit, diff: 0, time: 0 })),
];

const isGreen = (history: TFullHistoryTick[], digit: number) =>
    readAtoms(history, DIGIT_SIDES).atoms[digit].state === 'gaining';

// For each digit: 0 when it is green now, else how many of the next ticks landing on it in a row would turn it
// green (1 to HITS_TO_GREEN_MAX), or null when it needs more.
export const hitsToGreen = (history: TFullHistoryTick[]): (number | null)[] => {
    const green = gainingDigits(readAtoms(history, DIGIT_SIDES).atoms);
    return DIGITS.map(digit => {
        if (green.includes(digit)) return 0;
        for (let k = 1; k <= HITS_TO_GREEN_MAX; k++) {
            if (isGreen(withNext(history, Array(k).fill(digit)), digit)) return k;
        }
        return null;
    });
};

export type TSignalWarning = {
    key: string;
    label: string;
    // The digits that, as the next tick, would fire this side's signal.
    digits: number[];
};

// Sides one tick away from a signal: for each digit, the signal the next tick would give if it landed on it.
// A side already signalled is not warned about.
export const signalWarnings = (
    history: TFullHistoryTick[],
    contract_type: TSaContractType | 'digits',
    barrier: number | null
): TSignalWarning[] => {
    if (contract_type !== 'even_odd' && contract_type !== 'over_under') return [];
    const now = digitSignal(readAtoms(history, DIGIT_SIDES).atoms, contract_type, barrier);
    const warnings = new Map<string, TSignalWarning>();
    DIGITS.forEach(digit => {
        const next = digitSignal(readAtoms(withNext(history, [digit]), DIGIT_SIDES).atoms, contract_type, barrier);
        if (!next || next.key === now?.key) return;
        const warning = warnings.get(next.key) ?? { key: next.key, label: next.label, digits: [] };
        warning.digits.push(digit);
        warnings.set(next.key, warning);
    });
    return [...warnings.values()].sort((a, b) => b.digits.length - a.digits.length);
};

type TAtomScanRow = {
    symbol: string;
    ticks: number;
    // The side gaining fastest on this market (highest flow z), and whether that is beyond noise.
    top: TAtom;
    giver?: TAtom;
    // The digits gaining (green in the Atoms view), and the signal when DIGIT_SIGNAL_MIN or more of them
    // sit on one side (Even/Odd, Over/Under only).
    gaining_digits: number[];
    signal: TDigitSignal | null;
    // Sides the next tick could signal (see signalWarnings).
    warnings: TSignalWarning[];
};

// Atomic scan: reads every market's last 1000 ticks and ranks them by the strongest gaining side, the
// markets where one side is taking the most from the others first. Markets with too little history are left
// out. Markets with a digit signal come first, the most gaining digits first, then markets one tick away from
// one (a warning).

export const scanAtoms = (
    histories: Map<string, TFullHistoryTick[]>,
    sides: TAtomSide[],
    {
        contract_type = 'digits',
        barrier = null,
        rise_fall_ticks = 1,
    }: { contract_type?: TSaContractType | 'digits'; barrier?: number | null; rise_fall_ticks?: number } = {}
): TAtomScanRow[] => {
    const rows: TAtomScanRow[] = [];
    histories.forEach((history, symbol) => {
        if (history.length < ATOM_RECENT * 3) return;
        const reading = readAtoms(contractHistory(history, contract_type, rise_fall_ticks), sides);
        const top = [...reading.atoms].sort((a, b) => b.flow_z - a.flow_z)[0];
        const digit_atoms = readAtoms(history, DIGIT_SIDES).atoms;
        const signal = digitSignal(digit_atoms, contract_type, barrier);
        if (top)
            rows.push({
                symbol,
                ticks: reading.ticks,
                top,
                giver: reading.giver,
                gaining_digits: gainingDigits(digit_atoms),
                signal,
                warnings: signalWarnings(history, contract_type, barrier),
            });
    });
    // Signals first (the most green digits first), then warnings (the most firing digits first).
    const strength = (row: TAtomScanRow) =>
        row.signal ? 100 + row.signal.digits.length : (row.warnings[0]?.digits.length ?? 0);
    return rows.sort((a, b) => strength(b) - strength(a) || b.top.flow_z - a.top.flow_z);
};
