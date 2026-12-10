import { CANDLE_TYPE_LABELS, candleAnatomy, TCandleAnatomy } from './candles';
import { candlePatternCounts, deltaFlow, MODELS, normalize, TModelInput } from './models';

// Combines every model into one digit forecast for a RUN of the next `horizon` ticks (a bot doing
// 10-15 trades). Each model is backtested on the last BACKTEST starting points: the forecast it
// made at that point is held fixed and scored on the `horizon` digits that followed (mean log of
// the probability it gave them), so the models whose pattern actually held for a whole run get
// the weight — Bayesian model averaging. The no-edge baseline takes part, so when no model beats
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
    // Significance gate: is the pick's win rate over the last 1000 ticks above fair by more than
    // chance explains (one-sided z-test, Bonferroni-corrected for every barrier/digit tried), AND do
    // the methods beat the no-edge baseline in the backtest? Only then is it a tradeable signal.
    significant: boolean;
    p_value: number;
    observed: number; // win rate of this pick over the last 1000 ticks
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

// Prediction cache: key = epoch of the last tick a forecast was made after, value = each model's
// digit probabilities at that point. Predictions never change, so each point is computed once.
export type TScoreCache = Map<number, number[][]>;

const EVEN = (d: number) => d % 2 === 0;

// How many candidate picks each market chooses from (for the Bonferroni correction).
const CANDIDATES: Record<TPick['market'], number> = { even_odd: 2, over_under: 18, matches: 10, differs: 10 };
const SIGNIFICANCE = 0.05;
const TEST_WINDOW = 1000;

// Standard normal upper tail, P(Z > z) (Abramowitz-Stegun 7.1.26).
export const normalTail = (z: number) => {
    const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
    const erf =
        1 -
        t *
            (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
            Math.exp(-(z * z) / 2);
    return z >= 0 ? (1 - erf) / 2 : (1 + erf) / 2;
};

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
    cache: TScoreCache = new Map(),
    horizon = 1
): TForecast | null {
    const n = digits.length;
    if (n < MIN_TICKS) return null;
    const input = (end: number): TModelInput => ({ digits, quotes, end, candle_size });

    // Predictions each model made with the ticks before index t (cached by the epoch of tick t-1).
    const predictionsAt = (t: number) => {
        let preds = cache.get(epochs[t - 1]);
        if (!preds) {
            preds = MODELS.map(model => model.predict(input(t)));
            cache.set(epochs[t - 1], preds);
        }
        return preds;
    };

    // Backtest: forecasts made at t, held for the `horizon` ticks t..t+horizon-1.
    const last_start = n - horizon;
    const from = Math.max(MIN_TICKS / 2, last_start - BACKTEST + 1);
    const totals = MODELS.map(() => 0);
    const hits = MODELS.map(() => 0);
    let scored = 0;
    for (let t = from; t <= last_start; t++) {
        const preds = predictionsAt(t);
        preds.forEach((p, m) => {
            let log_sum = 0;
            for (let k = 0; k < horizon; k++) {
                const prob = p[digits[t + k]];
                log_sum += Math.log(Math.max(prob, 1e-6));
                // "hit" = the model gave the digit that came at least the fair 10%
                if (prob >= 0.1) hits[m] += 1;
            }
            totals[m] += log_sum / horizon;
        });
        scored += horizon;
    }
    // Forget predictions that fell out of the window.
    if (cache.size > (BACKTEST + horizon) * 3) {
        const keep = new Set(epochs.slice(from - 1));
        cache.forEach((_v, k) => {
            if (!keep.has(k)) cache.delete(k);
        });
    }

    const max_total = Math.max(...totals);
    const weights = normalize(totals.map(t => Math.exp(t - max_total)));
    const predictions = predictionsAt(n);
    const probabilities = normalize(
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => predictions.reduce((s, p, m) => s + weights[m] * p[d], 0))
    );

    const picks: TPick[] = (Object.keys(PICKERS) as (keyof typeof PICKERS)[]).map(market => {
        const decision = PICKERS[market](probabilities);
        const edge = decision.probability / decision.fair - 1;
        const agree = predictions.filter((p, m) => m > 0 && sameDecision(PICKERS[market](p), decision)).length;
        const sample = digits.slice(-TEST_WINDOW);
        const wins = sample.filter(d => pickWins(decision, d)).length;
        const z =
            (wins - sample.length * decision.fair) / Math.sqrt(sample.length * decision.fair * (1 - decision.fair));
        const p_value = normalTail(z);
        const significant = edge > 0 && weights[0] < 0.5 && p_value < SIGNIFICANCE / CANDIDATES[market];
        return {
            market,
            ...decision,
            label: labelOf(decision.contract, decision.barrier),
            edge,
            strength: significant ? strengthOf(edge) : 'none',
            agree,
            significant,
            p_value,
            observed: sample.length ? wins / sample.length : 0,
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
