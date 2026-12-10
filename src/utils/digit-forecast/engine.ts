import { CANDLE_TYPE_LABELS, candleAnatomy, TCandleAnatomy } from './candles';
import { candlePatternCounts, deltaFlow, MODELS, normalize, TModelInput } from './models';

// Combines every model into one digit forecast. Each model is scored on the last BACKTEST ticks
// (the log of the probability it gave to the digit that actually came) and weighted by that
// record — Bayesian model averaging. The no-edge baseline takes part, so when no model beats
// chance the forecast stays near 10% per digit and the picks say "no edge" instead of guessing.

export const BACKTEST = 150;
const MIN_TICKS = 120;

export type TPick = {
    market: 'even_odd' | 'over_under' | 'matches' | 'differs';
    label: string; // e.g. EVEN, OVER 3, MATCH 7, DIFFER 2
    contract: 'EVEN' | 'ODD' | 'OVER' | 'UNDER' | 'MATCH' | 'DIFFER';
    barrier: number | null; // OVER/UNDER barrier or the MATCH/DIFFER digit
    probability: number; // forecast chance of winning, 0-1
    fair: number; // chance with no edge
    edge: number; // probability / fair - 1
    strength: 'none' | 'weak' | 'moderate' | 'strong';
    agree: number; // methods whose own pick is the same
};

export type TModelReport = {
    id: string;
    name: string;
    describe: string;
    weight: number;
    top_digit: number;
    hit_rate: number;
};

export type TForecast = {
    probabilities: number[];
    picks: TPick[];
    models: TModelReport[];
    candle: {
        type_label: string;
        anatomy: TCandleAnatomy;
        samples: number;
        next_even_pct: number;
        next_over4_pct: number;
        next_top_digit: number;
    } | null;
    delta_flow: number; // average Δ strength of the last 50 ticks (percentage points)
    last50_deltas: number[];
    sample_size: number;
};

// Per-tick scores cache: key = epoch of the scored tick, value = log-probability per model.
export type TScoreCache = Map<number, number[]>;

const EVEN = (d: number) => d % 2 === 0;

const strengthOf = (edge: number): TPick['strength'] =>
    edge < 0.01 ? 'none' : edge < 0.03 ? 'weak' : edge < 0.06 ? 'moderate' : 'strong';

const sum = (p: number[], test: (d: number) => boolean) => p.reduce((s, v, d) => (test(d) ? s + v : s), 0);

export function pickEvenOdd(p: number[]) {
    const even = sum(p, EVEN);
    const is_even = even >= 0.5;
    const probability = is_even ? even : 1 - even;
    return { contract: (is_even ? 'EVEN' : 'ODD') as 'EVEN' | 'ODD', barrier: null, probability, fair: 0.5 };
}

// Equal edge (within rounding) → prefer the barrier with the higher chance of winning.
const better = (edge: number, fair: number, best_edge: number, best_fair: number) =>
    edge > best_edge + 1e-9 || (Math.abs(edge - best_edge) <= 1e-9 && fair > best_fair);

export function pickOverUnder(p: number[]) {
    let best = { contract: 'OVER' as 'OVER' | 'UNDER', barrier: 4, probability: sum(p, d => d > 4), fair: 0.5 };
    let best_edge = best.probability / best.fair - 1;
    for (let b = 0; b <= 8; b++) {
        const probability = sum(p, d => d > b);
        const fair = (9 - b) / 10;
        if (better(probability / fair - 1, fair, best_edge, best.fair)) {
            best = { contract: 'OVER', barrier: b, probability, fair };
            best_edge = probability / fair - 1;
        }
    }
    for (let b = 1; b <= 9; b++) {
        const probability = sum(p, d => d < b);
        const fair = b / 10;
        if (better(probability / fair - 1, fair, best_edge, best.fair)) {
            best = { contract: 'UNDER', barrier: b, probability, fair };
            best_edge = probability / fair - 1;
        }
    }
    return best;
}

export function pickMatch(p: number[]) {
    const digit = p.indexOf(Math.max(...p));
    return { contract: 'MATCH' as const, barrier: digit, probability: p[digit], fair: 0.1 };
}

export function pickDiffer(p: number[]) {
    const digit = p.indexOf(Math.min(...p));
    return { contract: 'DIFFER' as const, barrier: digit, probability: 1 - p[digit], fair: 0.9 };
}

const PICKERS = {
    even_odd: pickEvenOdd,
    over_under: pickOverUnder,
    matches: pickMatch,
    differs: pickDiffer,
} as const;

const sameDecision = (
    a: { contract: string; barrier: number | null },
    b: { contract: string; barrier: number | null }
) => a.contract === b.contract && a.barrier === b.barrier;

// Did a pick win on this digit?
export function pickWins(pick: Pick<TPick, 'contract' | 'barrier'>, digit: number) {
    switch (pick.contract) {
        case 'EVEN':
            return EVEN(digit);
        case 'ODD':
            return !EVEN(digit);
        case 'OVER':
            return digit > (pick.barrier ?? 4);
        case 'UNDER':
            return digit < (pick.barrier ?? 5);
        case 'MATCH':
            return digit === pick.barrier;
        default:
            return digit !== pick.barrier;
    }
}

const labelOf = (contract: TPick['contract'], barrier: number | null) =>
    barrier === null ? contract : `${contract} ${barrier}`;

export function buildForecast(
    digits: number[],
    quotes: number[],
    epochs: number[],
    candle_size: number,
    cache: TScoreCache = new Map()
): TForecast | null {
    const n = digits.length;
    if (n < MIN_TICKS) return null;
    const input = (end: number): TModelInput => ({ digits, quotes, end, candle_size });

    // Score every model on each of the last BACKTEST ticks (cached by epoch, so each tick is
    // scored once): the forecast made just before tick t, checked against tick t's digit.
    const from = Math.max(MIN_TICKS / 2, n - BACKTEST);
    const totals = MODELS.map(() => 0);
    const hits = MODELS.map(() => 0);
    let scored = 0;
    for (let t = from; t < n; t++) {
        let scores = cache.get(epochs[t]);
        if (!scores) {
            scores = MODELS.map(model => {
                const p = model.predict(input(t));
                return Math.log(Math.max(p[digits[t]], 1e-6));
            });
            cache.set(epochs[t], scores);
        }
        scores.forEach((s, m) => {
            totals[m] += s;
            // "hit" = the model gave the digit that came at least the fair 10%
            hits[m] += s >= Math.log(0.1) ? 1 : 0;
        });
        scored += 1;
    }
    // Forget scores of ticks that fell out of the window.
    if (cache.size > BACKTEST * 3) {
        const keep = new Set(epochs.slice(from));
        cache.forEach((_v, k) => {
            if (!keep.has(k)) cache.delete(k);
        });
    }

    const max_total = Math.max(...totals);
    const weights = normalize(totals.map(t => Math.exp(t - max_total)));
    const predictions = MODELS.map(model => model.predict(input(n)));
    const probabilities = normalize(
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => predictions.reduce((s, p, m) => s + weights[m] * p[d], 0))
    );

    const picks: TPick[] = (Object.keys(PICKERS) as (keyof typeof PICKERS)[]).map(market => {
        const decision = PICKERS[market](probabilities);
        const edge = decision.probability / decision.fair - 1;
        const agree = predictions.filter((p, m) => m > 0 && sameDecision(PICKERS[market](p), decision)).length;
        return {
            market,
            ...decision,
            label: labelOf(decision.contract, decision.barrier),
            edge,
            strength: strengthOf(edge),
            agree,
        };
    });

    const models: TModelReport[] = MODELS.map((model, m) => ({
        id: model.id,
        name: model.name,
        describe: model.describe,
        weight: weights[m],
        top_digit: predictions[m].indexOf(Math.max(...predictions[m])),
        hit_rate: scored ? hits[m] / scored : 0,
    }));

    // Candle read-out for the newest complete tick candle.
    let candle: TForecast['candle'] = null;
    if (n >= candle_size * 4) {
        const { counts, samples, current, candle: last } = candlePatternCounts(input(n));
        const total = counts.reduce((a, b) => a + b, 0) - 10; // minus the smoothing
        const pct = (test: (d: number) => boolean) =>
            total > 0 ? (counts.reduce((s, c, d) => (test(d) ? s + c - 1 : s), 0) / total) * 100 : 0;
        candle = {
            type_label: CANDLE_TYPE_LABELS[current],
            anatomy: candleAnatomy(last),
            samples,
            next_even_pct: pct(EVEN),
            next_over4_pct: pct(d => d > 4),
            next_top_digit: counts.indexOf(Math.max(...counts)),
        };
    }

    const { avg, strength } = deltaFlow(digits, n);
    const last50_deltas: number[] = [];
    for (let i = Math.max(1, n - 50); i < n; i++)
        last50_deltas.push((strength[digits[i]] - strength[digits[i - 1]]) * 100);

    return {
        probabilities,
        picks,
        models,
        candle,
        delta_flow: avg,
        last50_deltas,
        sample_size: Math.min(n, 1000),
    };
}
