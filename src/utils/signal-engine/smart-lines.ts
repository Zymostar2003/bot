import { calcGraviton, TGravitonOptions } from './graviton';
import { calcPulse, TPulseOptions } from './pulse';
import { TCandle, TGravitonPoint, TPulsePoint } from './types';

// Smart PULSE × GRAVITON engine.
//
// 1. Self-tuning lines. Every closed candle, each combination of Pulse period and Graviton slow period is
//    replayed over the loaded history: every cross it would have signalled is scored by where price went over
//    the next HORIZON candles (in ATRs, recent crosses weighing more). The lines on the chart then use the
//    combination that has worked best on this market and timeframe, switching only when another one is
//    clearly better.
// 2. Confirmed crosses. A cross is judged on closed candles only, so a signal can't appear and vanish while a
//    candle is still forming. A slow cross that creeps past the 10%-ATR gap over several candles still counts.
// 3. Market-aware filter + confidence. Each cross gets a confidence: how often this direction worked on this
//    market (with a prior, so few samples can't look certain), adjusted for trend agreement and how directional
//    the market is (Kaufman efficiency ratio). Crosses in choppy markets, without enough past crosses in that
//    direction, or below MIN_CONFIDENCE don't fire. On a market with no real pattern (e.g. a random walk), the
//    record stays near 50% and most crosses are skipped: that's the intended, honest outcome.

export type TSmartConfig = { pulse_period: number; graviton_max: number };
export type TCrossDir = 'BUY' | 'SELL';
export type TDirStats = { n: number; hits: number };
export type TRegime = 'trending' | 'mixed' | 'choppy';

export type TSmartTuning = {
    config: TSmartConfig;
    score: number; // recency-weighted average move after a cross, in ATRs (shrunk toward 0 for few samples)
    crosses: number;
    hits: number;
    by_dir: Record<TCrossDir, TDirStats>;
};

export type TSmartSignal = {
    dir: TCrossDir;
    confidence: number; // 0..1
    fired: boolean;
    regime: TRegime;
    reason: string;
};

/** The trader's other line settings (⚙): everything but the two periods the Smart engine tunes. */
export type TLineOptions = { graviton?: Omit<TGravitonOptions, 'n_max'>; pulse?: Omit<TPulseOptions, 'period'> };

export const DEFAULT_CONFIG: TSmartConfig = { pulse_period: 25, graviton_max: 34 };
export const PULSE_PERIODS = [14, 21, 25, 34];
export const GRAVITON_MAXES = [21, 34, 55];
export const HORIZON = 5; // candles after a cross used to judge it
export const MIN_CROSSES = 4; // fewer scored crosses than this: keep the default lines
export const MIN_CONFIDENCE = 0.55;
export const MIN_DIR_CROSSES = 8; // past crosses in the same direction needed before one can fire
// Confidence starts from 50% worth PRIOR_CROSSES crosses, so a lucky streak (or the optimism of having picked
// the best-looking settings) can't make a signal look surer than the record supports.
const PRIOR_CROSSES = 10;
const WARMUP = 50; // candles before crosses are counted (indicator warm-up)
const HALF_LIFE = 150; // candles: a cross this old counts half as much
const PRIOR_WEIGHT = 1.5; // pulls small-sample scores toward zero
const SWITCH_MARGIN = 0.05; // ATRs a new combination must beat the current one by
const ER_WINDOW = 20;
const CROSS_GAP = 0.1; // separation (in ATR) that confirms a cross, as in the reference

const sameConfig = (a: TSmartConfig, b: TSmartConfig) =>
    a.pulse_period === b.pulse_period && a.graviton_max === b.graviton_max;

// Crosses with hysteresis: the side flips only once the lines are more than CROSS_GAP × ATR apart.
export const findCrosses = (graviton: TGravitonPoint[], pulse: TPulsePoint[], start = WARMUP) => {
    const n = Math.min(graviton.length, pulse.length);
    const crosses: { index: number; dir: TCrossDir }[] = [];
    let side: 'above' | 'below' | null = null;
    for (let i = 0; i < n; i++) {
        const diff = pulse[i].value - graviton[i].value;
        const gap = (pulse[i].atr || 1e-9) * CROSS_GAP;
        if (diff > gap && side !== 'above') {
            if (side && i >= start) crosses.push({ index: i, dir: 'BUY' });
            side = 'above';
        } else if (diff < -gap && side !== 'below') {
            if (side && i >= start) crosses.push({ index: i, dir: 'SELL' });
            side = 'below';
        }
    }
    return crosses;
};

const emptyStats = (): Record<TCrossDir, TDirStats> => ({ BUY: { n: 0, hits: 0 }, SELL: { n: 0, hits: 0 } });

export const scoreCrosses = (
    candles: TCandle[],
    graviton: TGravitonPoint[],
    pulse: TPulsePoint[],
    config: TSmartConfig
): TSmartTuning => {
    const last = candles.length - 1;
    const by_dir = emptyStats();
    let weighted = 0;
    let weights = 0;
    let crosses = 0;
    let hits = 0;
    findCrosses(graviton, pulse).forEach(({ index, dir }) => {
        if (index + HORIZON > last) return; // outcome not known yet
        const atr = pulse[index].atr || 1e-9;
        const sign = dir === 'BUY' ? 1 : -1;
        const move = (sign * (+candles[index + HORIZON].close - +candles[index].close)) / atr;
        const weight = 0.5 ** ((last - index) / HALF_LIFE);
        weighted += weight * move;
        weights += weight;
        crosses += 1;
        by_dir[dir].n += 1;
        if (move > 0) {
            hits += 1;
            by_dir[dir].hits += 1;
        }
    });
    return { config, score: weighted / (weights + PRIOR_WEIGHT), crosses, hits, by_dir };
};

// Scores one pair of periods (the trader's own, with auto-tune off) on these (closed) candles.
export const scoreLines = (candles: TCandle[], config: TSmartConfig, options: TLineOptions = {}): TSmartTuning =>
    scoreCrosses(
        candles,
        calcGraviton(candles, { ...options.graviton, n_max: config.graviton_max }),
        calcPulse(candles, { ...options.pulse, period: config.pulse_period }),
        config
    );

// Picks the line settings that have worked best on these (closed) candles.
export const tuneLines = (
    candles: TCandle[],
    previous?: TSmartConfig | null,
    options: TLineOptions = {}
): TSmartTuning => {
    const gravitons = new Map(
        GRAVITON_MAXES.map(n_max => [n_max, calcGraviton(candles, { ...options.graviton, n_max })])
    );
    const pulses = new Map(PULSE_PERIODS.map(period => [period, calcPulse(candles, { ...options.pulse, period })]));

    const results: TSmartTuning[] = [];
    GRAVITON_MAXES.forEach(graviton_max =>
        PULSE_PERIODS.forEach(pulse_period => {
            const config = { pulse_period, graviton_max };
            results.push(scoreCrosses(candles, gravitons.get(graviton_max)!, pulses.get(pulse_period)!, config));
        })
    );

    const fallback = results.find(r => sameConfig(r.config, DEFAULT_CONFIG))!;
    const eligible = results.filter(r => r.crosses >= MIN_CROSSES);
    if (!eligible.length) return fallback;

    const best = eligible.reduce((a, b) => (b.score > a.score ? b : a));
    const current = previous && eligible.find(r => sameConfig(r.config, previous));
    // Stay put unless the new best is clearly better, so the lines don't jump around every candle.
    if (current && current.score >= best.score - SWITCH_MARGIN) return current;
    return best;
};

// Kaufman efficiency ratio: 1 = price went straight one way, 0 = it went nowhere.
export const efficiencyRatio = (candles: TCandle[], window = ER_WINDOW) => {
    const n = candles.length;
    if (n <= window) return 0;
    let path = 0;
    for (let i = n - window; i < n; i++) path += Math.abs(+candles[i].close - +candles[i - 1].close);
    if (!path) return 0;
    return Math.abs(+candles[n - 1].close - +candles[n - 1 - window].close) / path;
};

export const regimeOf = (er: number): TRegime => {
    if (er >= 0.35) return 'trending';
    if (er < 0.2) return 'choppy';
    return 'mixed';
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// Judges the cross (if any) on the last candle of `candles`, which must all be closed.
export const evaluateLastCross = (
    candles: TCandle[],
    graviton: TGravitonPoint[],
    pulse: TPulsePoint[],
    tuning: TSmartTuning
): TSmartSignal | null => {
    const i = Math.min(graviton.length, pulse.length) - 1;
    if (i < WARMUP) return null;
    const cross = findCrosses(graviton, pulse, i).find(c => c.index === i);
    if (!cross) return null;

    const { dir } = cross;
    const stats = tuning.by_dir[dir];
    // How often this direction worked here, pulled toward 50%.
    const base = (stats.hits + PRIOR_CROSSES / 2) / (stats.n + PRIOR_CROSSES);

    const atr = pulse[i].atr || 1e-9;
    const sign = dir === 'BUY' ? 1 : -1;
    const look = Math.min(5, i);
    const trend = (sign * (graviton[i].value - graviton[i - look].value)) / atr;
    const trend_adj = clamp(trend * 0.05, -0.1, 0.1);

    const er = efficiencyRatio(candles);
    const regime = regimeOf(er);
    const regime_adj = regime === 'trending' ? 0.05 : regime === 'choppy' ? -0.1 : 0;

    const confidence = clamp(base + trend_adj + regime_adj, 0.05, 0.95);
    let reason = '';
    if (regime === 'choppy') reason = 'Choppy market';
    else if (stats.n < MIN_DIR_CROSSES) reason = 'Not enough history';
    else if (confidence < MIN_CONFIDENCE) reason = 'Low confidence';
    return { dir, confidence, fired: !reason, regime, reason };
};
