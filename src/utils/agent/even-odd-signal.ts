// Even/Odd signal for the Agent tab.
//
// The rule (from watching the Δ lines): when the move from the previous digit to the latest one
// changes the digit's share by the same, or almost the same, amount in every rolling window, and
// at that moment an odd digit's share is above 11%, odd digits tend to follow; the same for even.
//
//  - Δ lines agree: for each window, Δ = share of the latest digit − share of the previous digit,
//    with every window ending at the latest tick. They agree when all are non-zero, share a sign,
//    and the largest minus the smallest is at most SIGNAL_TOLERANCE percentage points.
//  - Hot side: the parity of the digit with the highest share in the chosen window, if that share is
//    above HOT_PCT. Both sides above HOT_PCT → the higher one; a tie → no signal.
//
// The background check (backtestSignal) replays the same rule over the ticks already on screen and
// counts how often the next digit had the signalled parity, so each signal comes with how the rule
// has done on this asset recently.

export type TParity = 'EVEN' | 'ODD';

export const SIGNAL_TOLERANCE = 1.5;
export const HOT_PCT = 11;

export type TSignalOptions = {
    /** Rolling windows whose Δ lines must agree. */
    windows: readonly number[];
    /** Window whose digit shares decide the hot side. */
    hot_window: number;
    tolerance?: number;
    hot_pct?: number;
};

export type TSignal = {
    side: TParity;
    /** Δ% per window, in the order of `windows`. */
    deltas: number[];
    /** Largest Δ minus smallest Δ. */
    spread: number;
    hot_digit: number;
    hot_share: number;
};

export const parityOf = (digit: number): TParity => (digit % 2 === 0 ? 'EVEN' : 'ODD');

// counts[i][d] = how many of digits[0..i-1] equal d, so any window's counts come from two lookups.
export const prefixCounts = (digits: number[]): number[][] => {
    const counts: number[][] = [new Array(10).fill(0)];
    digits.forEach((d, i) => {
        const row = counts[i].slice();
        if (d >= 0 && d <= 9) row[d] += 1;
        counts.push(row);
    });
    return counts;
};

// Share (%) of `digit` in the `window` digits ending at index `end` (inclusive).
const shareAt = (counts: number[][], end: number, window: number, digit: number) =>
    ((counts[end + 1][digit] - counts[end + 1 - window][digit]) / window) * 100;

// The signal at index `end`, or null. Needs `end` to have at least the largest window of history.
export const evaluateSignalAt = (
    digits: number[],
    counts: number[][],
    end: number,
    { windows, hot_window, tolerance = SIGNAL_TOLERANCE, hot_pct = HOT_PCT }: TSignalOptions
): TSignal | null => {
    const longest = Math.max(hot_window, ...windows);
    if (end < 1 || end + 1 < longest) return null;
    const cur = digits[end];
    const prev = digits[end - 1];
    if (cur === prev) return null;

    const deltas = windows.map(w => shareAt(counts, end, w, cur) - shareAt(counts, end, w, prev));
    const all_up = deltas.every(d => d > 0);
    const all_down = deltas.every(d => d < 0);
    if (!all_up && !all_down) return null;
    const spread = Math.max(...deltas) - Math.min(...deltas);
    if (spread > tolerance) return null;

    let best = { digit: -1, share: -1, tie: false };
    for (let d = 0; d <= 9; d++) {
        const share = shareAt(counts, end, hot_window, d);
        if (share > best.share + 1e-9) best = { digit: d, share, tie: false };
        else if (Math.abs(share - best.share) <= 1e-9 && parityOf(d) !== parityOf(best.digit)) best.tie = true;
    }
    if (best.share <= hot_pct || best.tie) return null;

    return { side: parityOf(best.digit), deltas, spread, hot_digit: best.digit, hot_share: best.share };
};

// The signal at the latest tick, or null.
export const evaluateSignal = (digits: number[], options: TSignalOptions): TSignal | null =>
    evaluateSignalAt(digits, prefixCounts(digits), digits.length - 1, options);

export type TBacktest = { samples: number; wins: number };

// Replays the rule at every past tick that has enough history and a next tick, and counts how often
// the next digit had the signalled parity.
export const backtestSignal = (digits: number[], options: TSignalOptions): TBacktest => {
    const counts = prefixCounts(digits);
    let samples = 0;
    let wins = 0;
    for (let end = 1; end < digits.length - 1; end++) {
        const signal = evaluateSignalAt(digits, counts, end, options);
        if (signal) {
            samples += 1;
            if (parityOf(digits[end + 1]) === signal.side) wins += 1;
        }
    }
    return { samples, wins };
};

// Fewer than this many past signals: too few to judge, so the signal stands on its own.
export const MIN_BACKTEST_SAMPLES = 5;

// Whether the history check supports a signal: too few samples to judge, or right at least half the time.
export const isSupported = ({ samples, wins }: TBacktest): boolean =>
    samples < MIN_BACKTEST_SAMPLES || wins / samples >= 0.5;
