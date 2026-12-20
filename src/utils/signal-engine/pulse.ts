import { TCandle, TPulsePoint } from './types';

// Faithful port of calcPulse (reference: reference/index-335-black-bars.html, lines 5886-5948).
// PULSE LINE — Hilbert Momentum Trendline (HMT). Zero-lag EMA (ZLEMA), a Hilbert-style
// momentum slope, and a bounded velocity projection clamped to +-0.5 ATR. See the
// reference's lines 5854-5885 for the full algorithm description.
// The settings (Signal Engine ⚙, line-settings.ts), with the reference's values as defaults:
//  - period: the ZLEMA length (25); the Smart engine (smart-lines.ts) tunes it per market unless set by hand.
//  - smoothing: the second EMA over the ZLEMA (8); higher is smoother but slower.
//  - momentum: the EMA of the slope that leads the line (5).
//  - lead: how far ahead the momentum can push the line, in ATRs (0.5); 0 turns the lead off.
export type TPulseOptions = { period?: number; smoothing?: number; momentum?: number; lead?: number };

export function calcPulse(
    candles: TCandle[],
    { period = 25, smoothing = 8, momentum = 5, lead: lead_atr = 0.5 }: TPulseOptions = {}
): TPulsePoint[] {
    if (!candles || candles.length < 40) return [];
    const len = candles.length;
    const P = new Float64Array(len);
    for (let i = 0; i < len; i++) {
        P[i] = (+candles[i].high + +candles[i].low) / 2; // median price
    }

    // ── ATR for cross-confirmation threshold ──
    const atr = new Float64Array(len);
    let i: number, tr: number, pc: number;
    for (i = 0; i < len; i++) {
        pc = i > 0 ? +candles[i - 1].close : +candles[i].close;
        tr = Math.max(
            +candles[i].high - +candles[i].low,
            Math.abs(+candles[i].high - pc),
            Math.abs(+candles[i].low - pc)
        );
        atr[i] = i > 0 ? (atr[i - 1] * 13 + tr) / 14 : tr;
    }

    // ── LAYER 1: Zero-lag EMA (Ehlers/Mulloy ZLEMA) ──
    const PERIOD = period;
    const lag = Math.floor((PERIOD - 1) / 2);
    const k = 2 / (PERIOD + 1);
    const zlRaw = new Float64Array(len);
    zlRaw[0] = P[0];
    for (i = 1; i < len; i++) {
        // de-lagged input: price plus its own recent momentum
        const ip = i >= lag ? 2 * P[i] - P[i - lag] : P[i];
        zlRaw[i] = zlRaw[i - 1] + k * (ip - zlRaw[i - 1]); // EMA of the de-lagged series
    }
    // Second smoothing pass — a short EMA over the ZLEMA
    const zl = new Float64Array(len);
    const k2 = 2 / (smoothing + 1);
    zl[0] = zlRaw[0];
    for (i = 1; i < len; i++) {
        zl[i] = zl[i - 1] + k2 * (zlRaw[i] - zl[i - 1]);
    }

    // ── LAYER 2: Hilbert-style momentum slope (signal-processing velocity) ──
    const slope = new Float64Array(len),
        sEMA = new Float64Array(len);
    const ks = 2 / (momentum + 1);
    sEMA[0] = 0;
    for (i = 1; i < len; i++) {
        slope[i] = zl[i] - zl[i - 1];
        sEMA[i] = sEMA[i - 1] + ks * (slope[i] - sEMA[i - 1]);
    }

    // ── LAYER 3: bounded velocity projection ──
    const out: TPulsePoint[] = [];
    for (i = 0; i < len; i++) {
        const a = atr[i] || 1e-9;
        let lead = sEMA[i] * 1.0;
        // clamp the projection to +-lead ATR (0.5 in the reference)
        if (lead > lead_atr * a) lead = lead_atr * a;
        if (lead < -lead_atr * a) lead = -lead_atr * a;
        const val = zl[i] + lead;
        out.push({ time: candles[i].epoch, value: val, atr: a });
    }
    return out;
}
