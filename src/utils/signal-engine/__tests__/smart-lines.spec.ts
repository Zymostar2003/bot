import { calcGraviton } from '../graviton';
import { calcPulse } from '../pulse';
import {
    DEFAULT_CONFIG,
    efficiencyRatio,
    evaluateLastCross,
    findCrosses,
    GRAVITON_MAXES,
    PULSE_PERIODS,
    regimeOf,
    TSmartTuning,
    tuneLines,
} from '../smart-lines';
import { TCandle, TGravitonPoint, TPulsePoint } from '../types';

// Waves around a drift, with a little deterministic noise.
const makeCandles = (n: number, { wave = 40, amp = 20, drift = 0.02, noise = 1 } = {}): TCandle[] => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280 - 0.5) * noise;
    let prev = 1000;
    return Array.from({ length: n }, (_, i) => {
        const close = 1000 + i * drift + amp * Math.sin((2 * Math.PI * i) / wave) + rnd();
        const open = prev;
        prev = close;
        return { epoch: 60 * i, open, close, high: Math.max(open, close) + 0.5, low: Math.min(open, close) - 0.5 };
    });
};

const line = (values: number[]) => values.map((value, i) => ({ time: i, value, atr: 1, sigma: 0 }));

describe('smart-lines', () => {
    it('keeps the reference lines as the defaults', () => {
        const candles = makeCandles(200);
        expect(calcPulse(candles)).toEqual(calcPulse(candles, { period: 25 }));
        expect(calcGraviton(candles)).toEqual(calcGraviton(candles, { n_max: 34 }));
        expect(calcPulse(candles, { period: 14 })).not.toEqual(calcPulse(candles));
    });

    it('counts a slow cross that creeps past the gap over several candles', () => {
        const graviton = line(Array(60).fill(0)) as TGravitonPoint[];
        // Pulse below, touches, sits inside the gap for a while, then clears it: one BUY.
        const pulse = line([...Array(52).fill(-1), 0, 0.05, 0.05, 0.08, 0.2, 0.3, 0.3, 0.3]) as TPulsePoint[];
        expect(findCrosses(graviton, pulse)).toEqual([{ index: 56, dir: 'BUY' }]);
    });

    it('tunes to a market and scores the crosses it would have signalled', () => {
        const candles = makeCandles(1200);
        const tuning = tuneLines(candles);
        expect(PULSE_PERIODS).toContain(tuning.config.pulse_period);
        expect(GRAVITON_MAXES).toContain(tuning.config.graviton_max);
        expect(tuning.crosses).toBeGreaterThanOrEqual(4);
        expect(tuning.by_dir.BUY.n + tuning.by_dir.SELL.n).toBe(tuning.crosses);
        expect(tuning.hits).toBe(tuning.by_dir.BUY.hits + tuning.by_dir.SELL.hits);
    });

    it('only switches settings when another set is clearly better', () => {
        const candles = makeCandles(1200);
        const best = tuneLines(candles);
        // Starting from the best, it stays.
        expect(tuneLines(candles, best.config).config).toEqual(best.config);
        // Starting from any other set, it either stays (close enough) or moves to the best.
        const other = tuneLines(candles, DEFAULT_CONFIG).config;
        expect([DEFAULT_CONFIG, best.config]).toContainEqual(other);
    });

    it('falls back to the reference settings without enough history', () => {
        expect(tuneLines(makeCandles(70)).config).toEqual(DEFAULT_CONFIG);
    });

    it('reads the market regime from the efficiency ratio', () => {
        const straight = makeCandles(60, { amp: 0, drift: 1, noise: 0 });
        expect(efficiencyRatio(straight)).toBeCloseTo(1);
        expect(regimeOf(efficiencyRatio(straight))).toBe('trending');
        const zigzag = straight.map((c, i) => ({ ...c, close: 1000 + (i % 2) }));
        expect(regimeOf(efficiencyRatio(zigzag))).toBe('choppy');
    });

    it('fires a cross with a confidence, and skips it in a choppy market', () => {
        const graviton = line(Array(80).fill(0)) as TGravitonPoint[];
        const pulse = line([...Array(79).fill(-1), 1]) as TPulsePoint[];
        const tuning: TSmartTuning = {
            config: DEFAULT_CONFIG,
            score: 0.3,
            crosses: 20,
            hits: 15,
            by_dir: { BUY: { n: 10, hits: 8 }, SELL: { n: 10, hits: 7 } },
        };

        const trending = makeCandles(80, { amp: 0, drift: 1, noise: 0 });
        const fired = evaluateLastCross(trending, graviton, pulse, tuning)!;
        expect(fired.dir).toBe('BUY');
        expect(fired.fired).toBe(true);
        expect(fired.confidence).toBeGreaterThan(0.6);

        const choppy = trending.map((c, i) => ({ ...c, close: 1000 + (i % 2) }));
        const skipped = evaluateLastCross(choppy, graviton, pulse, tuning)!;
        expect(skipped.fired).toBe(false);
        expect(skipped.reason).toBe('Choppy market');

        const thin = { ...tuning, by_dir: { BUY: { n: 3, hits: 3 }, SELL: { n: 3, hits: 3 } } };
        expect(evaluateLastCross(trending, graviton, pulse, thin)!.reason).toBe('Not enough history');

        // No cross on the last candle: nothing to judge.
        expect(evaluateLastCross(trending, graviton, line(Array(80).fill(1)) as TPulsePoint[], tuning)).toBeNull();
    });

    it('tunes 1500 candles fast enough to run every closed candle', () => {
        const candles = makeCandles(1500);
        const start = Date.now();
        tuneLines(candles);
        expect(Date.now() - start).toBeLessThan(1500);
    });
});
