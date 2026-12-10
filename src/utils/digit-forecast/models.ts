import { buildTickCandles, classifyCandles } from './candles';

// Every model reads the ticks before index `end` and returns a probability for each digit 0-9
// (summing to 1) for the NEXT tick's last digit. They are the usual synthetic-digit "loops":
// frequency, drift, strength flow, Markov chains, gap cycles, runs, digit EMA, tick direction and
// candle type/anatomy. The engine weighs them by how well each actually predicted recent ticks.

export type TModelInput = { digits: number[]; quotes: number[]; end: number; candle_size: number };
export type TModel = { id: string; name: string; describe: string; predict: (input: TModelInput) => number[] };

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const UNIFORM = DIGITS.map(() => 0.1);

export const normalize = (weights: number[]) => {
    const total = weights.reduce((a, b) => a + b, 0);
    return total > 0 && Number.isFinite(total) ? weights.map(w => w / total) : [...UNIFORM];
};

// Digit counts over digits[from, to) plus `smoothing` per digit.
export const countDigits = (digits: number[], from: number, to: number, smoothing = 1) => {
    const counts = DIGITS.map(() => smoothing);
    for (let i = Math.max(0, from); i < to; i++) counts[digits[i]] += 1;
    return counts;
};

const freqWindow =
    (window: number, smoothing: number) =>
    ({ digits, end }: TModelInput) =>
        normalize(countDigits(digits, end - window, end, smoothing));

// Each digit's strength = its % over the 1000 ticks before `at`.
const strengthAt = (digits: number[], at: number) => normalize(countDigits(digits, at - 1000, at, 0));

// Strength drift: digits whose 1000-tick strength rose over the last 50 ticks get more weight.
const strengthDrift = ({ digits, end }: TModelInput) => {
    if (end < 100) return [...UNIFORM];
    const now = strengthAt(digits, end);
    const then = strengthAt(digits, end - 50);
    return normalize(DIGITS.map(d => Math.exp((now[d] - then[d]) * 100 * 0.8)));
};

// Agent Δ flow: the average strength change between consecutive digits over the last 50 ticks
// (the Δ% under the Agent's digit trail). Rising flow → strong digits favoured, falling → weak.
export const deltaFlow = (digits: number[], end: number) => {
    const strength = strengthAt(digits, end);
    let sum = 0;
    let n = 0;
    for (let i = Math.max(1, end - 50); i < end; i++) {
        sum += (strength[digits[i]] - strength[digits[i - 1]]) * 100;
        n += 1;
    }
    return { avg: n ? sum / n : 0, strength };
};
const agentDeltaFlow = ({ digits, end }: TModelInput) => {
    if (end < 60) return [...UNIFORM];
    const { avg, strength } = deltaFlow(digits, end);
    const tilt = Math.max(-1, Math.min(1, avg * 4));
    return normalize(DIGITS.map(d => Math.exp(tilt * (strength[d] - 0.1) * 100 * 0.5)));
};

// First-order Markov chain: what followed the current digit in the past.
const markov1 = ({ digits, end }: TModelInput) => {
    if (end < 2) return [...UNIFORM];
    const last = digits[end - 1];
    const counts = DIGITS.map(() => 1);
    for (let i = Math.max(1, end - 3000); i < end; i++) if (digits[i - 1] === last) counts[digits[i]] += 1;
    return normalize(counts);
};

// Second-order Markov chain: what followed the current pair of digits.
const markov2 = ({ digits, end }: TModelInput) => {
    if (end < 3) return [...UNIFORM];
    const a = digits[end - 2];
    const b = digits[end - 1];
    const counts = DIGITS.map(() => 0.5);
    for (let i = Math.max(2, end - 3000); i < end; i++)
        if (digits[i - 2] === a && digits[i - 1] === b) counts[digits[i]] += 1;
    return normalize(counts);
};

// Gap cycle: digits that have been absent longest are weighted up ("due" digits).
const gapCycle = ({ digits, end }: TModelInput) => {
    const gaps = DIGITS.map(() => 100);
    for (let i = end - 1, seen = 0; i >= Math.max(0, end - 100) && seen < 10; i--) {
        const d = digits[i];
        if (gaps[d] === 100) {
            gaps[d] = end - 1 - i;
            seen += 1;
        }
    }
    return normalize(gaps.map(g => 1 + g / 15));
};

// Run model: given the current run of a binary group (even/odd or low/high), how often did a run
// of that length continue in the past? The group probability is split by long-run frequency.
const runModel =
    (inGroup: (d: number) => boolean) =>
    ({ digits, end }: TModelInput) => {
        if (end < 50) return [...UNIFORM];
        const side = inGroup(digits[end - 1]);
        let run = 0;
        for (let i = end - 1; i >= 0 && inGroup(digits[i]) === side; i--) run += 1;
        // Walk the history: whenever a run had exactly the current length, did the next tick extend it?
        let continued = 1;
        let total = 2;
        const from = Math.max(0, end - 3000);
        let len = 1;
        for (let i = from + 1; i < end; i++) {
            const same = inGroup(digits[i]) === inGroup(digits[i - 1]);
            if (len === run) {
                total += 1;
                if (same) continued += 1;
            }
            len = same ? len + 1 : 1;
        }
        const p_same = continued / total;
        const base = normalize(countDigits(digits, end - 1000, end, 1));
        const same_mass = DIGITS.filter(d => inGroup(d) === side).reduce((s, d) => s + base[d], 0);
        return normalize(
            DIGITS.map(d =>
                inGroup(d) === side ? (base[d] / same_mass) * p_same : (base[d] / (1 - same_mass)) * (1 - p_same)
            )
        );
    };

const emaOf = (values: number[], period: number) => {
    const k = 2 / (period + 1);
    return values.reduce((ema, v, i) => (i === 0 ? v : v * k + ema * (1 - k)), 0);
};

// Digit EMA cross: fast vs slow EMA of the digit values tilts toward high or low digits.
const digitEmaCross = ({ digits, end }: TModelInput) => {
    if (end < 40) return [...UNIFORM];
    const recent = digits.slice(end - 40, end);
    const tilt = Math.max(-1, Math.min(1, (emaOf(recent, 5) - emaOf(recent, 20)) / 2));
    return normalize(DIGITS.map(d => Math.exp((tilt * (d - 4.5)) / 4.5)));
};

// Tick direction: digits that followed the same kind of price move (up / down / flat) as the last one.
const tickDirection = ({ digits, quotes, end }: TModelInput) => {
    if (end < 3) return [...UNIFORM];
    const sign = (i: number) => Math.sign(quotes[i] - quotes[i - 1]);
    const last = sign(end - 1);
    const counts = DIGITS.map(() => 1);
    for (let i = Math.max(2, end - 3000); i < end; i++) if (sign(i - 1) === last) counts[digits[i]] += 1;
    return normalize(counts);
};

// Candle pattern: which digits the candle AFTER a candle of the current type produced in the past.
export const candlePatternCounts = ({ digits, quotes, end, candle_size }: TModelInput) => {
    const candles = buildTickCandles(quotes, candle_size, end);
    const types = classifyCandles(candles);
    const current = types[types.length - 1];
    const counts = DIGITS.map(() => 1);
    let samples = 0;
    for (let j = 0; j < candles.length - 1; j++) {
        if (types[j] !== current) continue;
        samples += 1;
        const next = candles[j + 1];
        for (let i = next.start; i < next.end; i++) counts[digits[i]] += 1;
    }
    return { counts, samples, current, candle: candles[candles.length - 1] };
};
const candlePattern = (input: TModelInput) => {
    if (input.end < input.candle_size * 4) return [...UNIFORM];
    return normalize(candlePatternCounts(input).counts);
};

// Candle anatomy: where the newest tick closed inside the forming candle's range (near the high or
// the low) tilts toward high or low digits.
const candleAnatomyModel = ({ quotes, end, candle_size }: TModelInput) => {
    const start = Math.max(0, end - candle_size);
    if (end - start < 2) return [...UNIFORM];
    let high = -Infinity;
    let low = Infinity;
    for (let i = start; i < end; i++) {
        high = Math.max(high, quotes[i]);
        low = Math.min(low, quotes[i]);
    }
    if (high === low) return [...UNIFORM];
    const position = (quotes[end - 1] - low) / (high - low); // 0 = at the low, 1 = at the high
    const tilt = (position - 0.5) * 0.6;
    return normalize(DIGITS.map(d => Math.exp((tilt * (d - 4.5)) / 4.5)));
};

export const MODELS: TModel[] = [
    { id: 'baseline', name: 'No-edge baseline', describe: 'Every digit 10%', predict: () => [...UNIFORM] },
    {
        id: 'freq1000',
        name: 'Frequency (1000)',
        describe: 'Digit share of the last 1000 ticks',
        predict: freqWindow(1000, 1),
    },
    { id: 'freq50', name: 'Frequency (50)', describe: 'Digit share of the last 50 ticks', predict: freqWindow(50, 2) },
    {
        id: 'drift',
        name: 'Strength drift',
        describe: 'Change in 1000-tick strength over 50 ticks',
        predict: strengthDrift,
    },
    { id: 'delta', name: 'Agent Δ flow (50)', describe: 'Last 50 strength differences', predict: agentDeltaFlow },
    { id: 'markov1', name: 'Markov chain (1)', describe: 'What followed the current digit', predict: markov1 },
    { id: 'markov2', name: 'Markov chain (2)', describe: 'What followed the current two digits', predict: markov2 },
    { id: 'gap', name: 'Gap cycle', describe: 'Longest-absent digits weighted up', predict: gapCycle },
    {
        id: 'eo_run',
        name: 'Even/odd run',
        describe: 'How runs of this length ended before',
        predict: runModel(d => d % 2 === 0),
    },
    { id: 'ou_run', name: 'Low/high run', describe: 'Runs of 0-4 vs 5-9', predict: runModel(d => d <= 4) },
    { id: 'ema', name: 'Digit EMA cross', describe: 'Fast vs slow EMA of digit values', predict: digitEmaCross },
    { id: 'move', name: 'Tick direction', describe: 'Digits after the same up/down move', predict: tickDirection },
    { id: 'candle', name: 'Candle pattern', describe: 'Digits after this candle type', predict: candlePattern },
    {
        id: 'anatomy',
        name: 'Candle anatomy',
        describe: 'Close position in the candle range',
        predict: candleAnatomyModel,
    },
];
