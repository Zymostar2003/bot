import { calcGraviton } from '../graviton';
import {
    clampSetting,
    cleanLineSettings,
    DEFAULT_LINE_SETTINGS,
    gravitonOptions,
    LINE_SETTING_LIMITS,
    LINE_SETTINGS_STORAGE_KEY,
    loadLineSettings,
    pulseOptions,
    saveLineSettings,
} from '../line-settings';
import { calcPulse } from '../pulse';
import { DEFAULT_CONFIG, scoreCrosses, scoreLines, tuneLines } from '../smart-lines';
import { TCandle } from '../types';

const makeCandles = (n: number): TCandle[] => {
    let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280 - 0.5;
    let prev = 1000;
    return Array.from({ length: n }, (_, i) => {
        const close = 1000 + 15 * Math.sin((2 * Math.PI * i) / 37) + rnd() * 3;
        const open = prev;
        prev = close;
        return { epoch: 60 * i, open, close, high: Math.max(open, close) + 0.6, low: Math.min(open, close) - 0.4 };
    });
};

describe('line settings', () => {
    beforeEach(() => localStorage.clear());

    it('defaults to the reference values, which draw the same lines as before', () => {
        const candles = makeCandles(200);
        expect(calcGraviton(candles, gravitonOptions(DEFAULT_LINE_SETTINGS.graviton))).toEqual(calcGraviton(candles));
        expect(calcPulse(candles, pulseOptions(DEFAULT_LINE_SETTINGS.pulse))).toEqual(calcPulse(candles));
        expect(cleanLineSettings(null)).toEqual(DEFAULT_LINE_SETTINGS);
    });

    it('changes the lines with each setting', () => {
        const candles = makeCandles(200);
        const graviton = calcGraviton(candles);
        const pulse = calcPulse(candles);
        const { graviton: g, pulse: p } = DEFAULT_LINE_SETTINGS;
        expect(calcGraviton(candles, gravitonOptions({ ...g, fast: 4 }))).not.toEqual(graviton);
        expect(calcGraviton(candles, gravitonOptions({ ...g, smoothing: 0.1 }))).not.toEqual(graviton);
        expect(calcGraviton(candles, gravitonOptions({ ...g, fractal_window: 20 }))).not.toEqual(graviton);
        expect(calcGraviton(candles, gravitonOptions(g, 55))).toEqual(calcGraviton(candles, { n_max: 55 }));
        expect(calcPulse(candles, pulseOptions({ ...p, smoothing: 3 }))).not.toEqual(pulse);
        expect(calcPulse(candles, pulseOptions({ ...p, momentum: 10 }))).not.toEqual(pulse);
        expect(calcPulse(candles, pulseOptions(p, 14))).toEqual(calcPulse(candles, { period: 14 }));
        // No lead: the line is just the smoothed average.
        const no_lead = calcPulse(candles, pulseOptions({ ...p, lead: 0 }));
        const more_lead = calcPulse(candles, pulseOptions({ ...p, lead: 2 }));
        expect(no_lead).not.toEqual(pulse);
        expect(more_lead).not.toEqual(pulse);
    });

    it('holds values inside their limits and on their steps, and falls back on bad ones', () => {
        const { slow, smoothing } = LINE_SETTING_LIMITS.graviton;
        expect(clampSetting(500, slow, 34)).toBe(100);
        expect(clampSetting(-3, slow, 34)).toBe(5);
        expect(clampSetting(20.4, slow, 34)).toBe(20);
        expect(clampSetting(0.33, smoothing, 0.3)).toBe(0.35);
        expect(clampSetting('0.7', smoothing, 0.3)).toBe(0.7);
        expect(clampSetting('abc', slow, 34)).toBe(34);
        expect(clampSetting(NaN, slow, 34)).toBe(34);
        expect(
            cleanLineSettings({ auto: 'yes', graviton: { slow: 6, fast: 9, extra: 1 }, pulse: { lead: 9 } })
        ).toEqual({
            auto: true,
            graviton: { ...DEFAULT_LINE_SETTINGS.graviton, slow: 6, fast: 6 },
            pulse: { ...DEFAULT_LINE_SETTINGS.pulse, lead: 2 },
        });
    });

    it('keeps the settings on this device', () => {
        expect(loadLineSettings()).toEqual(DEFAULT_LINE_SETTINGS);
        const mine = cleanLineSettings({ auto: false, graviton: { slow: 40 }, pulse: { period: 18 } });
        saveLineSettings(mine);
        expect(JSON.parse(localStorage.getItem(LINE_SETTINGS_STORAGE_KEY) as string)).toEqual(mine);
        expect(loadLineSettings()).toEqual(mine);
        localStorage.setItem(LINE_SETTINGS_STORAGE_KEY, '{not json');
        expect(loadLineSettings()).toEqual(DEFAULT_LINE_SETTINGS);
    });

    it('lets the Smart engine score the trader’s own periods, and tune with the other settings', () => {
        const candles = makeCandles(900);
        const options = { graviton: { smoothing: 0.5 }, pulse: { smoothing: 4, lead: 1 } };
        const config = { pulse_period: 18, graviton_max: 40 };
        expect(scoreLines(candles, config, options)).toEqual(
            scoreCrosses(
                candles,
                calcGraviton(candles, { ...options.graviton, n_max: 40 }),
                calcPulse(candles, { ...options.pulse, period: 18 }),
                config
            )
        );
        expect(scoreLines(candles, DEFAULT_CONFIG)).toEqual(
            scoreCrosses(candles, calcGraviton(candles), calcPulse(candles), DEFAULT_CONFIG)
        );
        const tuned = tuneLines(candles, null, options);
        expect(tuned).toEqual(scoreLines(candles, tuned.config, options));
    });
});
