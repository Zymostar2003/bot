import { TGravitonOptions } from './graviton';
import { TPulseOptions } from './pulse';

// The Graviton and Pulse settings the trader can change on the Signal Engine (⚙ on the chart). They are kept on
// this device (localStorage) so they survive a reload. With `auto` on, the Smart engine still picks the Graviton
// slow period and the Pulse period for each market; every other setting is always the trader's.

export type TGravitonSettings = { slow: number; fast: number; smoothing: number; fractal_window: number };
export type TPulseSettings = { period: number; smoothing: number; momentum: number; lead: number };
export type TLineSettings = { auto: boolean; graviton: TGravitonSettings; pulse: TPulseSettings };
export type TLineName = 'graviton' | 'pulse';

// The reference's values.
export const DEFAULT_LINE_SETTINGS: TLineSettings = {
    auto: true,
    graviton: { slow: 34, fast: 2, smoothing: 0.3, fractal_window: 30 },
    pulse: { period: 25, smoothing: 8, momentum: 5, lead: 0.5 },
};

export type TSettingLimit = { min: number; max: number; step: number };

export const LINE_SETTING_LIMITS: {
    graviton: Record<keyof TGravitonSettings, TSettingLimit>;
    pulse: Record<keyof TPulseSettings, TSettingLimit>;
} = {
    graviton: {
        slow: { min: 5, max: 100, step: 1 },
        fast: { min: 1, max: 10, step: 0.5 },
        smoothing: { min: 0.05, max: 1, step: 0.05 },
        fractal_window: { min: 10, max: 60, step: 1 },
    },
    pulse: {
        period: { min: 3, max: 100, step: 1 },
        smoothing: { min: 1, max: 30, step: 1 },
        momentum: { min: 1, max: 20, step: 1 },
        lead: { min: 0, max: 2, step: 0.1 },
    },
};

export const LINE_SETTINGS_STORAGE_KEY = 'signal_engine_line_settings';

/** `value` held inside the limit and rounded to its step; the default if it isn't a number. */
export const clampSetting = (value: unknown, limit: TSettingLimit, fallback: number) => {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) return fallback;
    const held = Math.min(limit.max, Math.max(limit.min, number));
    const stepped = limit.min + Math.round((held - limit.min) / limit.step) * limit.step;
    // Rounding off the float noise of the steps (0.1 + 0.2 ...).
    return Math.round(Math.min(limit.max, stepped) * 1e6) / 1e6;
};

const cleanGroup = <T extends Record<string, number>>(
    raw: unknown,
    defaults: T,
    limits: Record<keyof T, TSettingLimit>
) => {
    const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const result = { ...defaults };
    (Object.keys(defaults) as (keyof T)[]).forEach(key => {
        result[key] = clampSetting(source[key as string], limits[key], defaults[key]) as T[keyof T];
    });
    return result;
};

/** Settings from anywhere (saved JSON, a form) made whole and valid: unknown or bad values fall back to defaults. */
export const cleanLineSettings = (raw: unknown): TLineSettings => {
    const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const graviton = cleanGroup(source.graviton, DEFAULT_LINE_SETTINGS.graviton, LINE_SETTING_LIMITS.graviton);
    // The fastest period can't be slower than the slowest.
    if (graviton.fast > graviton.slow) graviton.fast = Math.min(graviton.slow, LINE_SETTING_LIMITS.graviton.fast.max);
    return {
        auto: typeof source.auto === 'boolean' ? source.auto : DEFAULT_LINE_SETTINGS.auto,
        graviton,
        pulse: cleanGroup(source.pulse, DEFAULT_LINE_SETTINGS.pulse, LINE_SETTING_LIMITS.pulse),
    };
};

export const loadLineSettings = (): TLineSettings => {
    try {
        const saved = localStorage.getItem(LINE_SETTINGS_STORAGE_KEY);
        return cleanLineSettings(saved ? JSON.parse(saved) : null);
    } catch {
        return cleanLineSettings(null);
    }
};

export const saveLineSettings = (settings: TLineSettings) => {
    try {
        localStorage.setItem(LINE_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // Private mode or full storage: the settings still apply until the page is closed.
    }
};

/** Graviton's options; `slow` replaces the slow period (the Smart engine's pick in auto mode). */
export const gravitonOptions = (settings: TGravitonSettings, slow = settings.slow): TGravitonOptions => ({
    n_max: slow,
    n_min: settings.fast,
    smoothing: settings.smoothing,
    fractal_window: settings.fractal_window,
});

/** Pulse's options; `period` replaces the period (the Smart engine's pick in auto mode). */
export const pulseOptions = (settings: TPulseSettings, period = settings.period): TPulseOptions => ({
    period,
    smoothing: settings.smoothing,
    momentum: settings.momentum,
    lead: settings.lead,
});
