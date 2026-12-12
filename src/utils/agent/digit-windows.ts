// Rolling digit windows for the Agent tab: each digit's share (%) of the last N ticks, for
// N = 1000, 500, 300, 100 and 50, and the step-by-step change in that share as the trail moves
// from one digit to the next.

export const ROLLING_WINDOWS = [1000, 500, 300, 100, 50] as const;
export type TRollingWindow = (typeof ROLLING_WINDOWS)[number];

// Line colour per window on the Δ lines panel (kept clear of the trail's even green / odd amber).
export const WINDOW_COLORS: Record<TRollingWindow, string> = {
    1000: '#2563eb',
    500: '#7c3aed',
    300: '#0891b2',
    100: '#db2777',
    50: '#dc2626',
};

// Each digit's share (%) of `digits`; all zeros when empty.
export const digitPct = (digits: number[]): number[] => {
    const counts = new Array(10).fill(0);
    digits.forEach(d => {
        if (d >= 0 && d <= 9) counts[d] += 1;
    });
    const n = digits.length || 1;
    return counts.map(c => (c / n) * 100);
};

// Each digit's share (%) over the last `window` digits.
export const windowPct = (digits: number[], window: number): number[] => digitPct(digits.slice(-window));

// Shares for every rolling window at once.
export const allWindowPcts = (digits: number[]): Record<TRollingWindow, number[]> =>
    ROLLING_WINDOWS.reduce(
        (acc, w) => {
            acc[w] = windowPct(digits, w);
            return acc;
        },
        {} as Record<TRollingWindow, number[]>
    );

// Δ% for each step of `trail`: the share of the digit arrived at minus the share of the digit left,
// using `pcts` (one window's shares). One value per step, so trail.length - 1 values.
export const stepDeltas = (trail: number[], pcts: number[]): number[] => {
    const deltas: number[] = [];
    for (let i = 1; i < trail.length; i++) deltas.push(pcts[trail[i]] - pcts[trail[i - 1]]);
    return deltas;
};
