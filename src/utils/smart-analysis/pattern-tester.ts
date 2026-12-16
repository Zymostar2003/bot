import { TTick } from '@/utils/signal-engine/types';

// Pattern tester: does the shape of the price (trend on a long and a short scale, speed, candle size) say
// anything about the NEXT tick's last digit?
//
// Every tick is labelled from the ticks before it only (no peeking), then the next tick's last digit is the
// outcome. The history is split in time: the first part ("learn") picks, for every pattern, the bet that did
// best there; the later part ("check") then measures that same bet on ticks it has never seen. A pattern passes
// the check when it beats pure chance by a margin that chance alone rarely gives, after allowing for the number
// of patterns tried (testing many patterns always finds some lucky ones). The last part ("recheck") is unseen
// too: a pattern that passed the check only counts as an edge if it beats chance there as well. On real Deriv
// history, patterns that passed the check alone did not repeat, so the recheck is what separates luck from an edge.

export type TTesterSettings = {
    /** Ticks back for the long-scale trend. */
    long_ticks: number;
    /** Ticks back for the short-scale trend (microscale) and for speed. */
    short_ticks: number;
    /** Ticks per candle, for the candle-size label. */
    candle_ticks: number;
    /** Share of the history used to learn. */
    learn_share: number;
    /** Share used to check; the rest (the newest ticks) rechecks. */
    check_share: number;
    /** Barrier for Over/Under bets (Over b wins on digits > b, Under b on digits < b). */
    barrier: number;
    /** Patterns with fewer check samples than this are left out of the verdict. */
    min_samples: number;
};

export const DEFAULT_TESTER_SETTINGS: TTesterSettings = {
    long_ticks: 60,
    short_ticks: 5,
    candle_ticks: 10,
    learn_share: 0.5,
    check_share: 0.25,
    barrier: 4,
    min_samples: 150,
};

export type TBet = {
    id: string;
    label: string;
    /** Chance of winning with a random digit. */
    chance: number;
    wins: (digit: number) => boolean;
};

export const makeBets = (barrier: number): TBet[] => [
    { id: 'even', label: 'Even', chance: 0.5, wins: d => d % 2 === 0 },
    { id: 'odd', label: 'Odd', chance: 0.5, wins: d => d % 2 === 1 },
    { id: 'over', label: `Over ${barrier}`, chance: (9 - barrier) / 10, wins: d => d > barrier },
    { id: 'under', label: `Under ${barrier}`, chance: barrier / 10, wins: d => d < barrier },
    ...Array.from({ length: 10 }, (_, digit) => ({
        id: `match${digit}`,
        label: `Matches ${digit}`,
        chance: 0.1,
        wins: (d: number) => d === digit,
    })),
];

export type TPatternParts = {
    long: 'up' | 'down' | 'flat';
    short: 'up' | 'down' | 'flat';
    speed: 'fast' | 'slow';
    candle: 'long' | 'short';
};

export type TPatternResult = {
    key: string;
    parts: TPatternParts;
    /** How often the pattern came up, over the whole history. */
    share: number;
    bet: TBet;
    learn: { samples: number; wins: number; rate: number };
    check: TSample;
    recheck: TSample;
    /** 'edge': beat chance on the check and the recheck; 'faded': passed the check, not the recheck. */
    status: 'edge' | 'faded' | 'none';
    is_edge: boolean;
};

export type TSample = { samples: number; wins: number; rate: number; z: number };

export type TTesterResult = {
    ticks: number;
    learn_ticks: number;
    check_ticks: number;
    recheck_ticks: number;
    /** Overall digit spread (share of each digit 0-9), for reference. */
    digit_share: number[];
    patterns: TPatternResult[];
    /** z a pattern needs on the check part, after allowing for how many were tried. */
    z_needed: number;
    /** z a pattern that passed the check needs on the recheck, allowing for how many passed. */
    recheck_z_needed: number;
    edges: TPatternResult[];
    faded: TPatternResult[];
};

export const lastDigit = (quote: number, pip: number) => {
    const text = quote.toFixed(pip);
    return Number(text[text.length - 1]);
};

const direction = (delta: number, flat_below: number): TPatternParts['long'] => {
    if (Math.abs(delta) <= flat_below) return 'flat';
    return delta > 0 ? 'up' : 'down';
};

const median = (values: number[]) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
};

const PART_LABELS: Record<string, string> = {
    up: '↑',
    down: '↓',
    flat: '→',
};

export const describePattern = (parts: TPatternParts) =>
    `Long ${PART_LABELS[parts.long]} · Short ${PART_LABELS[parts.short]} · ${parts.speed} · ${parts.candle} candle`;

/**
 * Labels every tick from the ticks before it. Thresholds (what counts as flat, fast or a long candle) come from
 * the learn part only, so the check part stays unseen.
 */
export const labelTicks = (quotes: number[], settings: TTesterSettings, learn_end: number) => {
    const { long_ticks, short_ticks, candle_ticks } = settings;
    const start = Math.max(long_ticks, short_ticks, candle_ticks);
    const moves = (i: number, back: number) => quotes[i] - quotes[i - back];
    const candleBody = (i: number) => Math.abs(quotes[i] - quotes[i - candle_ticks + 1]);

    const learn_range = Array.from({ length: Math.max(0, learn_end - start) }, (_, k) => k + start);
    const long_flat = median(learn_range.map(i => Math.abs(moves(i, long_ticks)))) * 0.25;
    const short_flat = median(learn_range.map(i => Math.abs(moves(i, short_ticks)))) * 0.25;
    const fast_from = median(learn_range.map(i => Math.abs(moves(i, short_ticks))));
    const long_candle_from = median(learn_range.map(candleBody));

    const labels: (TPatternParts | null)[] = quotes.map((_, i) => {
        if (i < start) return null;
        return {
            long: direction(moves(i, long_ticks), long_flat),
            short: direction(moves(i, short_ticks), short_flat),
            speed: Math.abs(moves(i, short_ticks)) > fast_from ? 'fast' : 'slow',
            candle: candleBody(i) > long_candle_from ? 'long' : 'short',
        };
    });
    return labels;
};

const keyOf = (p: TPatternParts) => `${p.long}|${p.short}|${p.speed}|${p.candle}`;

// One-sided z-score of `wins` out of `samples` against a win chance of `chance`.
export const zScore = (wins: number, samples: number, chance: number) => {
    if (!samples) return 0;
    const spread = Math.sqrt(chance * (1 - chance) * samples);
    return spread ? (wins - chance * samples) / spread : 0;
};

// z that pure chance passes with probability below 5% / trials (one-sided; a Bonferroni allowance).
export const zNeeded = (trials: number) => {
    const p = 0.05 / Math.max(1, trials);
    // Inverse of the upper normal tail by bisection (plenty precise for a threshold).
    const tail = (z: number) => 0.5 * erfc(z / Math.SQRT2);
    let low = 0;
    let high = 10;
    for (let k = 0; k < 60; k++) {
        const mid = (low + high) / 2;
        if (tail(mid) > p) low = mid;
        else high = mid;
    }
    return high;
};

// Complementary error function (Numerical Recipes erfcc; error below 1.2e-7).
const erfc = (x: number) => {
    const z = Math.abs(x);
    const t = 1 / (1 + 0.5 * z);
    const r =
        t *
        Math.exp(
            -z * z -
                1.26551223 +
                t *
                    (1.00002368 +
                        t *
                            (0.37409196 +
                                t *
                                    (0.09678418 +
                                        t *
                                            (-0.18628806 +
                                                t *
                                                    (0.27886807 +
                                                        t *
                                                            (-1.13520398 +
                                                                t *
                                                                    (1.48851413 +
                                                                        t * (-0.82215223 + t * 0.17087277))))))))
        );
    return x >= 0 ? r : 2 - r;
};

export const runPatternTest = (
    ticks: TTick[],
    pip: number,
    settings: TTesterSettings = DEFAULT_TESTER_SETTINGS
): TTesterResult => {
    const quotes = ticks.map(t => t.quote);
    const digits = quotes.map(q => lastDigit(q, pip));
    const learn_end = Math.floor(quotes.length * settings.learn_share);
    const check_end = Math.floor(quotes.length * (settings.learn_share + settings.check_share));
    const labels = labelTicks(quotes, settings, learn_end);
    const bets = makeBets(settings.barrier);

    type TCount = { parts: TPatternParts; total: number; learn: number[]; check: number[]; recheck: number[] };
    const counts = new Map<string, TCount>();
    // Outcome of tick i's pattern is digit i + 1 (the next tick).
    for (let i = 0; i < quotes.length - 1; i++) {
        const parts = labels[i];
        if (!parts) continue;
        const key = keyOf(parts);
        let count = counts.get(key);
        if (!count) {
            count = {
                parts,
                total: 0,
                learn: new Array(10).fill(0),
                check: new Array(10).fill(0),
                recheck: new Array(10).fill(0),
            };
            counts.set(key, count);
        }
        count.total += 1;
        const outcome = i + 1;
        let part = count.recheck;
        if (outcome < learn_end) part = count.learn;
        else if (outcome < check_end) part = count.check;
        part[digits[outcome]] += 1;
    }

    const labelled = [...counts.values()].reduce((sum, c) => sum + c.total, 0);
    const winsOf = (spread: number[], bet: TBet) => spread.reduce((sum, n, d) => sum + (bet.wins(d) ? n : 0), 0);
    const sum = (spread: number[]) => spread.reduce((a, b) => a + b, 0);

    const patterns: TPatternResult[] = [...counts.entries()].map(([key, c]) => {
        const learn_samples = sum(c.learn);
        // The bet that beat its own chance by the most on the learn part (by z, so rare bets aren't favoured).
        const scored = bets.map(bet => ({ bet, z: zScore(winsOf(c.learn, bet), learn_samples, bet.chance) }));
        const { bet } = scored.reduce((best, s) => (s.z > best.z ? s : best));
        const learn_wins = winsOf(c.learn, bet);
        const sample = (spread: number[]): TSample => {
            const samples = sum(spread);
            const wins = winsOf(spread, bet);
            return { samples, wins, rate: samples ? wins / samples : 0, z: zScore(wins, samples, bet.chance) };
        };
        return {
            key,
            parts: c.parts,
            share: labelled ? c.total / labelled : 0,
            bet,
            learn: {
                samples: learn_samples,
                wins: learn_wins,
                rate: learn_samples ? learn_wins / learn_samples : 0,
            },
            check: sample(c.check),
            recheck: sample(c.recheck),
            status: 'none',
            is_edge: false,
        };
    });

    const tested = patterns.filter(p => p.check.samples >= settings.min_samples);
    const z_needed = zNeeded(tested.length);
    const passed = tested.filter(p => p.check.z >= z_needed);
    const recheck_z_needed = zNeeded(passed.length);
    passed.forEach(p => {
        p.is_edge = p.recheck.samples >= settings.min_samples / 2 && p.recheck.z >= recheck_z_needed;
        p.status = p.is_edge ? 'edge' : 'faded';
    });
    patterns.sort((a, b) => b.check.z - a.check.z);

    const digit_share = new Array(10).fill(0);
    digits.forEach(d => (digit_share[d] += 1));

    return {
        ticks: quotes.length,
        learn_ticks: learn_end,
        check_ticks: check_end - learn_end,
        recheck_ticks: quotes.length - check_end,
        digit_share: digit_share.map(n => (digits.length ? n / digits.length : 0)),
        patterns,
        z_needed,
        recheck_z_needed,
        edges: patterns.filter(p => p.status === 'edge'),
        faded: patterns.filter(p => p.status === 'faded'),
    };
};
