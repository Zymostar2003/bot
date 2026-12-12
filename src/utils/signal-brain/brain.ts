// The AI node: one place that every digit-signal logic in the app feeds into.
//
// For each digit contract group (Even/Odd, Over/Under, Matches/Differs) the node takes the pick
// from the Av averages and asks every branch what it thinks of that exact pick. Each branch answers
// with a vote from -1 (against) to +1 (for):
//
//  - av:       the Av rule: the pick's edge on the averages, and whether every window agrees.
//  - stats:    a significance test. The pick's hit count in separate, non-overlapping stretches of
//              history (latest 50, then 50-100, 100-300, ...) is turned into a z-score per stretch
//              and combined. Because the pick was chosen as the best of several candidates, the
//              z-score a random market would give the best one anyway is subtracted first, so plain
//              noise scores about zero.
//  - delta:    the Δ-lines Even/Odd rule (Even/Odd only), from one of the last 3 ticks, and only
//              while its own history check on this asset isn't losing.
//  - scanner:  the Scanner's scorer for the same contract (and against the opposite one).
//  - history:  a self-check: the node's own calls replayed over the past ticks on this asset,
//              scored against the digit that came next.
//
// The votes are combined as a weighted average (the consensus). Weights start from BASE_WEIGHTS
// and are learned per asset: every past tick shows whether each branch's vote was right about the
// next digit (better or worse than the fair chance), and branches that have been right get more say.
//
// A pick is a candidate when the Av rule fires, the consensus is at least READY_CONSENSUS, at least
// MIN_AGREE branches back it and no branch is strongly against it. It becomes "ready" once it has
// stayed a candidate for CONFIRM_TICKS ticks in a row (the Agent) or straight away for a one-off
// snapshot (the Scanner). The chance shown is calibrated: the raw edge is scaled by how much the
// branches back it, so a pick only a few branches like doesn't claim its full raw edge.
//
// All of this reads past ticks. Synthetic index digits come from a random number generator, so no
// rule can promise the next digit; the self-check is there to show how the calls have really done.

import { analyseWindows, CONFIRM_TICKS, pickKey, TAverageSignal, TDigitGroup } from '@/utils/agent/average-analysis';
import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import { backtestSignal, evaluateSignalAt, isSupported, parityOf, prefixCounts } from '@/utils/agent/even-odd-signal';
import type { TContractType, TScoreResult } from '@/utils/scanner/types';

export type TSourceId = 'av' | 'stats' | 'delta' | 'scanner' | 'history';
export const SOURCE_IDS: TSourceId[] = ['av', 'stats', 'delta', 'scanner', 'history'];
export const SOURCE_LABEL: Record<TSourceId, string> = {
    av: 'Av',
    stats: 'Stats',
    delta: 'Δ',
    scanner: 'Scanner',
    history: 'Self-check',
};
export const BASE_WEIGHTS: Record<TSourceId, number> = { av: 1, stats: 1.2, delta: 0.6, scanner: 1, history: 1.2 };

export const LIVE_WINDOWS = [1000, 500, 300, 100, 50];
// The replay must leave room for many past ticks inside the ~1200 kept in memory, so it skips the
// 1000 window.
export const REPLAY_WINDOWS = [500, 300, 100, 50];

export const READY_CONSENSUS = 0.3;
export const WATCH_CONSENSUS = 0.1;
export const MIN_AGREE = 3;
export const STRONG_AGAINST = -0.4;
// A vote counts as for or against when it is at least this far from zero.
export const VOTE_DEADBAND = 0.15;
// Past calls needed before the self-check has a say.
export const MIN_CHECK_CALLS = 8;
// Samples needed before a branch's learned weight moves from its base weight.
const MIN_LEARN_SAMPLES = 20;

// What the best of a group's candidates scores on pure noise, subtracted from its z-score.
// Even/Odd has 2 candidates; Over/Under's 8 barriers move together, so they count as fewer;
// Matches/Differs picks the hottest or coldest of 10 digits.
const SELECTION_Z: Record<TDigitGroup, number> = { evenodd: 0.56, overunder: 1.0, matchesdiffers: 1.5 };

export type TVote = { id: TSourceId; value: number; note: string };
export type TBrainLevel = 'wait' | 'watch' | 'ready';

export type TBrainPick = {
    group: TDigitGroup;
    contract: TDigitContract;
    barrier: number | null;
    /** Calibrated chance (%): the fair chance plus the raw edge scaled by the consensus. */
    chance: number;
    /** Chance (%) by the Av averages alone. */
    raw_chance: number;
    fair: number;
    /** raw_chance − fair, in percentage points. */
    edge: number;
    votes: TVote[];
    /** Weighted average vote, −1 to 1. */
    consensus: number;
    /** The same without the Scanner's vote, for the Scanner to blend with its own score. */
    independent: number;
    agree: number;
    against: number;
    /** 0-100: 50 + 50 × consensus. */
    score: number;
    /** Every check passes except holding for CONFIRM_TICKS ticks. */
    is_candidate: boolean;
    /** Ticks in a row this pick has been a candidate (0 for a snapshot). */
    held: number;
    level: TBrainLevel;
    av: TAverageSignal;
};

export type TSourceTally = { n: number; s: number };
export type TSelfCheck = { calls: number; hits: number; expected: number; variance: number };
export type TReplay = {
    sources: Record<TSourceId, TSourceTally>;
    checks: Record<TDigitGroup, TSelfCheck>;
};

export type TBrainReport = {
    picks: TBrainPick[];
    /** The highest-scoring ready pick, else the highest-scoring watch pick, else null. */
    best: TBrainPick | null;
    weights: Record<TSourceId, number>;
    replay: TReplay;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

const EVENS = [0, 2, 4, 6, 8];
const ODDS = [1, 3, 5, 7, 9];
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

// Digits that win for a contract.
export const winningDigits = (contract: TDigitContract, barrier: number | null): number[] => {
    const b = barrier ?? 0;
    switch (contract) {
        case 'DIGITEVEN':
            return EVENS;
        case 'DIGITODD':
            return ODDS;
        case 'DIGITOVER':
            return range(b + 1, 9);
        case 'DIGITUNDER':
            return range(0, b - 1);
        case 'DIGITMATCH':
            return [b];
        case 'DIGITDIFF':
        default:
            return range(0, 9).filter(d => d !== b);
    }
};

type TCounts = number[][];

const countIn = (counts: TCounts, from: number, to: number, digits: number[]) =>
    digits.reduce((sum, d) => sum + counts[to][d] - counts[from][d], 0);

// Each digit's share (%) over the `window` digits ending at `end` (inclusive).
const pctsAt = (counts: TCounts, end: number, window: number) => {
    const to = end + 1;
    const from = to - window;
    return Array.from({ length: 10 }, (_, d) => ((counts[to][d] - counts[from][d]) / window) * 100);
};

// ── Branches ──

const avVote = (s: TAverageSignal, min_edge: number): TVote => {
    const strength = clamp(s.edge / (2 * min_edge), 0, 1);
    const agreeing = s.window_edges.filter(e => e > 0).length;
    const value = s.is_aligned ? strength : strength * 0.3;
    return {
        id: 'av',
        value,
        note: `${s.edge >= 0 ? '+' : ''}${s.edge.toFixed(1)} on the average · ${agreeing}/${s.window_edges.length} windows agree`,
    };
};

// Combined z-score of the pick over separate stretches of history ending at `end`, minus what the
// best candidate scores on noise.
const statsVote = (
    counts: TCounts,
    end: number,
    windows: number[],
    group: TDigitGroup,
    contract: TDigitContract,
    barrier: number | null
): TVote => {
    const wins = winningDigits(contract, barrier);
    const p = wins.length / 10;
    const bounds = [0, ...[...windows].sort((a, b) => a - b)];
    const to = end + 1;
    const zs: number[] = [];
    for (let i = 1; i < bounds.length; i++) {
        const n = bounds[i] - bounds[i - 1];
        const hits = countIn(counts, to - bounds[i], to - bounds[i - 1], wins);
        zs.push((hits - n * p) / Math.sqrt(n * p * (1 - p)));
    }
    const z = zs.length ? zs.reduce((a, b) => a + b, 0) / Math.sqrt(zs.length) : 0;
    const adjusted = z - SELECTION_Z[group];
    const positive = zs.filter(v => v > 0).length;
    return {
        id: 'stats',
        value: Math.tanh(adjusted / 1.5),
        note: `z ${z.toFixed(2)} (noise ≈ ${SELECTION_Z[group].toFixed(1)}) · ${positive}/${zs.length} stretches up`,
    };
};

const DELTA_LOOKBACK = 3;

// The Δ-lines rule's side from one of the last ticks; null when it hasn't fired.
const deltaSideAt = (digits: number[], counts: TCounts, end: number, windows: number[]) => {
    const hot_window = Math.max(...windows);
    for (let k = 0; k < DELTA_LOOKBACK; k++) {
        const signal = evaluateSignalAt(digits, counts, end - k, { windows, hot_window });
        if (signal) return { side: signal.side, age: k };
    }
    return null;
};

const deltaVote = (found: ReturnType<typeof deltaSideAt>, contract: TDigitContract, supported = true): TVote | null => {
    if (!found) return { id: 'delta', value: 0, note: 'No Δ-lines signal in the last 3 ticks' };
    const side = contract === 'DIGITEVEN' ? 'EVEN' : 'ODD';
    const recency = 1 - found.age * 0.2;
    const value = (found.side === side ? 0.7 : -0.7) * recency * (supported ? 1 : 0.3);
    return {
        id: 'delta',
        value,
        note: `Δ lines say ${found.side}${found.age ? ` (${found.age} tick${found.age > 1 ? 's' : ''} ago)` : ''}${
            supported ? '' : ' · losing on this asset lately'
        }`,
    };
};

const SCANNER_CT: Record<TDigitContract, TContractType> = {
    DIGITEVEN: 'DIGITEVEN',
    DIGITODD: 'DIGITODD',
    DIGITOVER: 'DIGITOVER',
    DIGITUNDER: 'DIGITUNDER',
    DIGITMATCH: 'DIGITMATCH',
    DIGITDIFF: 'DIGITDIFF',
};
const OPPOSITE: Record<TDigitContract, TDigitContract> = {
    DIGITEVEN: 'DIGITODD',
    DIGITODD: 'DIGITEVEN',
    DIGITOVER: 'DIGITUNDER',
    DIGITUNDER: 'DIGITOVER',
    DIGITMATCH: 'DIGITDIFF',
    DIGITDIFF: 'DIGITMATCH',
};

const scanStrength = (res?: TScoreResult) =>
    !res ? 0 : res.quality === 'SIGNAL' ? res.score / 100 : res.quality === 'WATCH' ? (0.5 * res.score) / 100 : 0;

const digitOfDir = (dir: string) => {
    const m = dir.match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
};

export type TScannerScores = Partial<Record<TContractType, TScoreResult>>;

const scannerVote = (scores: TScannerScores, contract: TDigitContract, barrier: number | null): TVote | null => {
    const own = scores[SCANNER_CT[contract]];
    const rival = scores[SCANNER_CT[OPPOSITE[contract]]];
    if (!own && !rival) return null;
    let support = scanStrength(own);
    let oppose = scanStrength(rival);
    const is_md = contract === 'DIGITMATCH' || contract === 'DIGITDIFF';
    if (own && support > 0 && barrier !== null) {
        const d = own.barrier ?? digitOfDir(own.dir);
        // Matches/Differs must name the same digit; Over/Under only the same direction.
        if (d !== barrier) support *= is_md ? 0 : 0.7;
    }
    // A Match against our Differs (or the other way round) only conflicts on the same digit.
    if (is_md && rival && oppose > 0 && (rival.barrier ?? digitOfDir(rival.dir)) !== barrier) oppose = 0;
    const value = clamp(support - oppose, -1, 1);
    const verdict = (res?: TScoreResult) => (res ? `${res.dir} ${res.quality} ${res.score}` : '—');
    return { id: 'scanner', value, note: `Scanner: ${verdict(own)} · against: ${verdict(rival)}` };
};

const historyVote = (check: TSelfCheck): TVote => {
    if (check.calls < MIN_CHECK_CALLS) {
        return { id: 'history', value: 0, note: `Only ${check.calls} past calls so far` };
    }
    const z = (check.hits - check.expected) / Math.sqrt(Math.max(check.variance, 1e-9));
    const rate = (check.hits / check.calls) * 100;
    const fair = (check.expected / check.calls) * 100;
    return {
        id: 'history',
        value: Math.tanh(z / 2),
        note: `Right ${rate.toFixed(0)}% of ${check.calls} past calls (fair ${fair.toFixed(0)}%)`,
    };
};

const weighted = (votes: TVote[], weights: Record<TSourceId, number>, skip?: TSourceId) => {
    let sum = 0;
    let total = 0;
    votes.forEach(v => {
        if (v.id === skip) return;
        sum += weights[v.id] * v.value;
        total += weights[v.id];
    });
    return total ? sum / total : 0;
};

// ── Learning ──

const emptyTallies = (): Record<TSourceId, TSourceTally> => ({
    av: { n: 0, s: 0 },
    stats: { n: 0, s: 0 },
    delta: { n: 0, s: 0 },
    scanner: { n: 0, s: 0 },
    history: { n: 0, s: 0 },
});
const emptyCheck = (): TSelfCheck => ({ calls: 0, hits: 0, expected: 0, variance: 0 });

// How much better than fair a vote turned out: +ve when the branch was right about the next digit.
export const voteScore = (value: number, won: boolean, fair_p: number) =>
    (Math.sign(value) * ((won ? 1 : 0) - fair_p)) / Math.sqrt(fair_p * (1 - fair_p));

export const addTally = (tally: TSourceTally, value: number, won: boolean, fair_p: number) => {
    if (Math.abs(value) < VOTE_DEADBAND) return;
    tally.n += 1;
    tally.s += voteScore(value, won, fair_p);
};

// Each branch's weight from how its votes have done: base × (1 + 0.3 × z), kept within 0.4-2 ×.
export const learnedWeights = (...tallies: Array<Partial<Record<TSourceId, TSourceTally>>>) => {
    const weights = { ...BASE_WEIGHTS };
    SOURCE_IDS.forEach(id => {
        let n = 0;
        let s = 0;
        tallies.forEach(t => {
            n += t[id]?.n ?? 0;
            s += t[id]?.s ?? 0;
        });
        if (n >= MIN_LEARN_SAMPLES) weights[id] = BASE_WEIGHTS[id] * clamp(1 + (0.3 * s) / Math.sqrt(n), 0.4, 2);
    });
    return weights;
};

const MIN_EDGE_OF: Record<TDigitGroup, number> = { evenodd: 2, overunder: 2.5, matchesdiffers: 2 };

// Replays the node over the past: at every tick with enough history it makes its calls (Av, stats
// and Δ branches) and checks them against the next digit. Gives each branch's track record and the
// node's own self-check per group.
export const replayBrain = (digits: number[], windows: number[] = REPLAY_WINDOWS): TReplay => {
    const sources = emptyTallies();
    const checks: Record<TDigitGroup, TSelfCheck> = {
        evenodd: emptyCheck(),
        overunder: emptyCheck(),
        matchesdiffers: emptyCheck(),
    };
    const longest = Math.max(...windows);
    if (digits.length < longest + 2) return { sources, checks };
    const counts = prefixCounts(digits);

    for (let end = longest - 1; end < digits.length - 1; end++) {
        const next = digits[end + 1];
        const signals = analyseWindows(windows.map(w => pctsAt(counts, end, w)));
        const delta_found = deltaSideAt(digits, counts, end, windows);
        signals.forEach(s => {
            const wins = winningDigits(s.contract, s.barrier);
            const p = wins.length / 10;
            const won = wins.includes(next);
            const votes: TVote[] = [
                avVote(s, MIN_EDGE_OF[s.group]),
                statsVote(counts, end, windows, s.group, s.contract, s.barrier),
            ];
            if (s.group === 'evenodd') {
                const dv = deltaVote(delta_found, s.contract);
                if (dv) votes.push(dv);
            }
            votes.forEach(v => addTally(sources[v.id], v.value, won, p));
            const consensus = weighted(votes, BASE_WEIGHTS);
            if (s.is_signal && consensus >= READY_CONSENSUS) {
                const check = checks[s.group];
                check.calls += 1;
                check.hits += won ? 1 : 0;
                check.expected += p;
                check.variance += p * (1 - p);
            }
        });
    }
    return { sources, checks };
};

export type TBrainInput = {
    digits: number[];
    /** The Scanner's scores for the digit contracts on the same ticks, if available. */
    scanner?: TScannerScores;
    /** Extra branch track record (e.g. live learning shared between the Agent and the Scanner). */
    learned?: Partial<Record<TSourceId, TSourceTally>>;
    /** A replay already worked out for these digits. */
    replay?: TReplay;
    /** Ticks each group's pick has already been a candidate, keyed by group; omit for a snapshot. */
    held?: Partial<Record<TDigitGroup, { key: string; count: number }>>;
};

// Runs every branch on the latest tick and combines them into one verdict per digit group.
export const analyseBrain = ({ digits, scanner, learned, replay: given_replay, held }: TBrainInput): TBrainReport => {
    const replay = given_replay ?? replayBrain(digits);
    const weights = learnedWeights(replay.sources, learned ?? {});
    const windows = LIVE_WINDOWS.filter(w => w <= digits.length);
    if (!windows.length || digits.length < 2) return { picks: [], best: null, weights, replay };

    const counts = prefixCounts(digits);
    const end = digits.length - 1;
    const signals = analyseWindows(windows.map(w => pctsAt(counts, end, w)));
    const delta_found = deltaSideAt(digits, counts, end, windows);
    const delta_supported =
        delta_found !== null &&
        isSupported(
            backtestSignal(digits, {
                windows: windows.filter(w => w <= REPLAY_WINDOWS[0]),
                hot_window: Math.min(Math.max(...windows), REPLAY_WINDOWS[0]),
            })
        );

    const picks = signals.map((s): TBrainPick => {
        const fair = winningDigits(s.contract, s.barrier).length * 10;
        const votes: TVote[] = [
            avVote(s, MIN_EDGE_OF[s.group]),
            statsVote(counts, end, windows, s.group, s.contract, s.barrier),
        ];
        if (s.group === 'evenodd') {
            const dv = deltaVote(delta_found, s.contract, delta_supported);
            if (dv) votes.push(dv);
        }
        const sv = scanner ? scannerVote(scanner, s.contract, s.barrier) : null;
        if (sv) votes.push(sv);
        votes.push(historyVote(replay.checks[s.group]));

        const consensus = weighted(votes, weights);
        const independent = weighted(votes, weights, 'scanner');
        const agree = votes.filter(v => v.value >= VOTE_DEADBAND).length;
        const against = votes.filter(v => v.value <= -VOTE_DEADBAND).length;
        const is_candidate =
            s.is_signal &&
            consensus >= READY_CONSENSUS &&
            agree >= MIN_AGREE &&
            !votes.some(v => v.value <= STRONG_AGAINST);
        const before = held?.[s.group];
        const held_count = held ? (is_candidate ? (before?.key === pickKey(s) ? before.count : 0) + 1 : 0) : 0;
        const is_ready = is_candidate && (!held || held_count >= CONFIRM_TICKS);
        let level: TBrainLevel = 'wait';
        if (is_ready) level = 'ready';
        else if (is_candidate || (consensus >= WATCH_CONSENSUS && s.edge > 0)) level = 'watch';

        return {
            group: s.group,
            contract: s.contract,
            barrier: s.barrier,
            chance: round1(fair + s.edge * clamp(consensus, 0, 1)),
            raw_chance: s.chance,
            fair,
            edge: s.edge,
            votes,
            consensus,
            independent,
            agree,
            against,
            score: Math.round(50 + 50 * consensus),
            is_candidate,
            held: held_count,
            level,
            av: s,
        };
    });

    const rank = (p: TBrainPick) => (p.level === 'ready' ? 2 : p.level === 'watch' ? 1 : 0) * 1000 + p.score;
    const ranked = picks.filter(p => p.level !== 'wait').sort((a, b) => rank(b) - rank(a));
    return { picks, best: ranked[0] ?? null, weights, replay };
};

// The held counts to carry to the next tick.
export const heldOf = (report: TBrainReport) =>
    report.picks.reduce<NonNullable<TBrainInput['held']>>((acc, p) => {
        acc[p.group] = { key: pickKey(p), count: p.held };
        return acc;
    }, {});

export const isWin = (pick: Pick<TBrainPick, 'contract' | 'barrier'>, digit: number) =>
    winningDigits(pick.contract, pick.barrier).includes(digit);

export { CONFIRM_TICKS, parityOf };
