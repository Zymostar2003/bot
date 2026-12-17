import React from 'react';
import {
    CandlestickData,
    ColorType,
    createChart,
    CrosshairMode,
    IChartApi,
    ISeriesApi,
    LineData,
    LineStyle,
    SeriesMarker,
    Time,
    UTCTimestamp,
} from 'lightweight-charts';
import { observer } from 'mobx-react-lite';
import DigitPercentCircles from '@/components/shared/digit-percent-circles';
import { useStore } from '@/hooks/useStore';
import { canFindDoji, DOJI_FRAME_SECONDS, latestDojiLines, TDojiLevelPoint } from '@/utils/signal-engine/doji';
import { tallyBreakouts, TDojiBreakout } from '@/utils/signal-engine/doji-breakout';
import { TRegime, TSmartSignal, TSmartTuning } from '@/utils/signal-engine/smart-lines';
import { TCandle, TChartMarker, TGravitonPoint, TPulsePoint } from '@/utils/signal-engine/types';
import { Localize, localize } from '@deriv-com/translations';
import { DojiLevelsPrimitive } from './doji-levels-primitive';
import './signal-engine-chart.scss';

// Candle spacing in px (the candle body is ~80% of it). Phones get 8px (~40 candles on screen)
// instead of squeezing a fixed 80 candles into the width, which left ~3px-wide candles.
const BAR_SPACING_NARROW = 8;
const BAR_SPACING_WIDE = 12;
const NARROW_WIDTH = 600;
const MIN_BAR_SPACING = 2;

// Vertical zoom: the price scale keeps auto-fitting the candles, and these margins (fractions of
// the chart height left empty above/below them) decide how tall the candles are drawn. Smaller
// margins stretch the candles, bigger ones squeeze them. Defaults match lightweight-charts'.
const DEFAULT_MARGIN_TOP = 0.2;
const DEFAULT_MARGIN_BOTTOM = 0.1;
const MAX_MARGINS_TOTAL = 0.9;
const PANEL_GAP_PX = 8;

export const getScaleMargins = (v_scale: number, min_top = 0) => {
    let top = DEFAULT_MARGIN_TOP * v_scale;
    let bottom = DEFAULT_MARGIN_BOTTOM * v_scale;
    // Keep the candles below the digit circles while they're open.
    if (top < min_top) {
        bottom = bottom * ((1 - min_top) / (1 - top));
        top = min_top;
    }
    const total = top + bottom;
    if (total > MAX_MARGINS_TOTAL) {
        const shrink = MAX_MARGINS_TOTAL / total;
        top *= shrink;
        bottom *= shrink;
    }
    return { top, bottom };
};

const getDefaultBarSpacing = (width: number) => (width < NARROW_WIDTH ? BAR_SPACING_NARROW : BAR_SPACING_WIDE);

// Faithful port of initChart/updateChart/updateGraviton/updatePulse and the Graviton×Pulse
// crossover markers (reference: reference/index-335-black-bars.html, lines 12276-12419 and
// 12679-12748). The VFPI sub-pane (`#vfp-pane`) and indicator toggle bar (`#ind-toggle-bar`)
// are `display:none !important` / `display:none` dead code in the reference — never shown,
// never toggled — and are not ported, same as the "Patterns room" precedent.
// Reads from document.body, not document.documentElement: the .theme--light/.theme--dark
// classes that actually define --general-main-1 and friends are applied to <body>
// (MainBody, src/components/layout/main-body/index.tsx), not <html>. CSS custom properties
// only cascade down the DOM tree, so document.documentElement's computed style never sees
// them — every token read here was silently missing and falling back to the hardcoded dark
// defaults below regardless of the active theme.
const readToken = (name: string, fallback: string) => {
    if (typeof window === 'undefined') return fallback;
    const value = getComputedStyle(document.body).getPropertyValue(name).trim();
    return value || fallback;
};

const buildChartOptions = () => ({
    // Lets lightweight-charts own an internal ResizeObserver on the container and keep the
    // canvas matched to it — a fixed width/height read once at mount (the previous approach)
    // locks the canvas to whatever the container's width happened to be at that instant,
    // which is wrong when the container was still being laid out (e.g. a flex item that
    // hadn't yet claimed its full row width — see .signal-engine's `width: 100%` fix).
    autoSize: true,
    layout: {
        background: { type: ColorType.Solid, color: readToken('--general-main-1', '#0e0e11') },
        textColor: readToken('--text-less-prominent', '#818181'),
    },
    grid: {
        vertLines: { color: readToken('--border-normal', '#1e2230') },
        horzLines: { color: readToken('--border-normal', '#1e2230') },
    },
    crosshair: { mode: CrosshairMode.Normal },
    rightPriceScale: { borderColor: readToken('--border-normal', '#2a2d3e'), autoScale: true },
    timeScale: {
        borderColor: readToken('--border-normal', '#2a2d3e'),
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        minBarSpacing: MIN_BAR_SPACING,
        fixLeftEdge: false,
        fixRightEdge: false,
    },
    // The chart follows the finger: drag the price scale (right) up/down to zoom vertically, drag
    // the time scale (bottom) sideways to zoom horizontally, pinch to zoom, drag the chart to pan
    // in any direction; double-tap an axis to reset it. Vertical touch-drag must be on: with it
    // off, lightweight-charts hands vertical finger moves on the price scale to page scrolling,
    // so the price scale ignored the finger. The Signal Engine page fits the screen, so nothing
    // is lost by not scrolling the page from the chart.
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
    handleScale: {
        axisDoubleClickReset: { time: true, price: true },
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
    },
});

// Decimals shown on the price scale and labels. Never fewer than the market quotes in: the
// market's pip size (from active_symbols / the tick stream) and the most decimals seen in the
// candle prices themselves, so e.g. 1s indices and forex never get their last digits cut off.
const MAX_PRECISION = 8;
const countDecimals = (value: number) => {
    if (!Number.isFinite(value)) return 0;
    const text = value.toFixed(MAX_PRECISION).replace(/0+$/, '');
    const dot = text.indexOf('.');
    return dot === -1 ? 0 : text.length - dot - 1;
};

export const getPricePrecision = (candles: TCandle[], pip_size?: number) => {
    let precision = Number.isFinite(pip_size) ? Math.max(0, Math.floor(pip_size as number)) : 0;
    // The latest candles are enough to see the market's real decimal count.
    for (const c of candles.slice(-200)) {
        precision = Math.max(
            precision,
            countDecimals(c.open),
            countDecimals(c.high),
            countDecimals(c.low),
            countDecimals(c.close)
        );
    }
    return Math.min(MAX_PRECISION, Math.max(precision, 2));
};

const toCandleData = (candles: TCandle[]): CandlestickData<Time>[] =>
    candles
        .map(c => ({
            time: c.epoch as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
        }))
        .sort((a, b) => (a.time as number) - (b.time as number));

const toLineData = (points: (TGravitonPoint | TPulsePoint)[]): LineData<Time>[] =>
    points
        .map(p => ({ time: p.time as UTCTimestamp, value: p.value }))
        .sort((a, b) => (a.time as number) - (b.time as number));

// Latest 30-minute doji colours: opening level, closing level, wick tips.
export const DOJI_COLORS = { open: '#2563eb', close: '#d946ef', tip: '#f59e0b' };
// Doji breakouts: up and down, and one that failed (closed back across the doji's body).
export const BREAKOUT_COLORS = { up: '#16a34a', down: '#dc2626', failed: '#9ca3af' };

const hhmm = (epoch: number) =>
    new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

// An arrow on each breakout candle: green up, red down, grey once it failed. The latest doji's is labelled.
const toBreakoutMarkers = (breakouts: TDojiBreakout[], latest_doji_start?: number): SeriesMarker<Time>[] =>
    breakouts
        .map(b => ({
            time: b.time as UTCTimestamp,
            position: b.direction === 'up' ? ('belowBar' as const) : ('aboveBar' as const),
            shape: b.direction === 'up' ? ('arrowUp' as const) : ('arrowDown' as const),
            color: b.outcome === 'failed' ? BREAKOUT_COLORS.failed : BREAKOUT_COLORS[b.direction],
            text: b.doji_start === latest_doji_start ? localize('Breakout') : '',
        }))
        .sort((a, b) => (a.time as number) - (b.time as number));

// How the latest doji's breakout stands, for the legend.
const breakoutState = (breakout: TDojiBreakout | undefined) => {
    if (!breakout) return localize('Waiting for a breakout close');
    const way = breakout.direction === 'up' ? `▲ ${localize('Broke up')}` : `▼ ${localize('Broke down')}`;
    if (breakout.outcome === 'hit') return `${way} ${hhmm(breakout.time)} · ${localize('target hit')}`;
    if (breakout.outcome === 'failed') return `${way} ${hhmm(breakout.time)} · ${localize('failed')}`;
    return `${way} ${hhmm(breakout.time)} · ${localize('in play')}`;
};

// "▲ 14/22" — breakouts that reached their target out of those settled (still open ones aren't counted).
const tallyText = (arrow: string, tally: { hit: number; failed: number }) => {
    const settled = tally.hit + tally.failed;
    return settled ? `${arrow} ${tally.hit}/${settled} (${Math.round((100 * tally.hit) / settled)}%)` : `${arrow} 0/0`;
};

const toLevelData = (points: TDojiLevelPoint[]): LineData<Time>[] =>
    points.map(p => ({ time: p.time as UTCTimestamp, value: p.value }));

// The half hour a doji covers, in local time: "14:30–15:00".
const formatHalfHour = (start: number) => `${hhmm(start)}–${hhmm(start + DOJI_FRAME_SECONDS)}`;

const toMarkers = (markers: TChartMarker[]): SeriesMarker<Time>[] =>
    markers.map(m => ({
        time: m.time as UTCTimestamp,
        position: m.position,
        color: m.color,
        shape: m.shape,
        text: m.text,
    }));

const DigitCircles = observer(() => {
    const { signal_engine } = useStore();
    return <DigitPercentCircles history={signal_engine.full_history} />;
});

const SKIP_REASON: Record<string, string> = {
    'Choppy market': localize('choppy'),
    'Not enough history': localize('learning'),
    'Low confidence': localize('low confidence'),
};

const REGIME_LABEL: Record<TRegime, string> = {
    trending: localize('Trending'),
    mixed: localize('Mixed'),
    choppy: localize('Choppy'),
};

// What the Smart PULSE × GRAVITON engine is doing: the settings it tuned for this market, how often its
// crosses were right here, the market regime, and the last cross it judged (fired or skipped, and why).
const SmartStatus = ({
    tuning,
    regime,
    last,
}: {
    tuning: TSmartTuning | null;
    regime: TRegime | null;
    last: TSmartSignal | null;
}) => {
    if (!tuning) {
        return (
            <div className='signal-engine-chart__smart' role='status'>
                <Localize i18n_default_text='Smart lines: learning this market…' />
            </div>
        );
    }
    const { config, crosses, hits } = tuning;
    const hit_rate = crosses ? Math.round((hits / crosses) * 100) : 0;
    return (
        <div className='signal-engine-chart__smart' role='status'>
            <span className='signal-engine-chart__smart-row'>
                <strong>
                    <Localize i18n_default_text='Smart' />
                </strong>
                {` P${config.pulse_period} · G${config.graviton_max}`}
                {crosses > 0 && ` · ${localize('{{rate}}% right ({{n}})', { rate: hit_rate, n: crosses })}`}
                {regime && (
                    <span className={`signal-engine-chart__regime signal-engine-chart__regime--${regime}`}>
                        {REGIME_LABEL[regime]}
                    </span>
                )}
            </span>
            {last && (
                <span
                    className={`signal-engine-chart__smart-row signal-engine-chart__smart-last${
                        last.fired ? ` signal-engine-chart__smart-last--${last.dir.toLowerCase()}` : ''
                    }`}
                >
                    {last.fired
                        ? localize('Last: {{dir}} {{conf}}%', {
                              dir: last.dir,
                              conf: Math.round(last.confidence * 100),
                          })
                        : localize('Skipped {{dir}} {{conf}}% · {{reason}}', {
                              dir: last.dir,
                              conf: Math.round(last.confidence * 100),
                              reason: SKIP_REASON[last.reason] ?? last.reason,
                          })}
                </span>
            )}
        </div>
    );
};

const SignalEngineChart = observer(() => {
    const { signal_engine, ui } = useStore();
    const {
        symbol,
        granularity,
        pip_size,
        candle_history,
        graviton_data,
        pulse_data,
        chart_markers,
        indicator_visibility,
        smart_tuning,
        smart_regime,
        last_smart_signal,
        doji_30m,
        doji_breakouts,
        toggleIndicator,
    } = signal_engine;
    const show_doji = indicator_visibility.doji;
    const latest_doji = doji_30m[doji_30m.length - 1];
    const latest_breakout = latest_doji
        ? doji_breakouts.find(b => b.doji_start === latest_doji.frame_start)
        : undefined;
    const breakout_tally = tallyBreakouts(doji_breakouts);

    const container_ref = React.useRef<HTMLDivElement | null>(null);
    const chart_ref = React.useRef<IChartApi | null>(null);
    const candle_series_ref = React.useRef<ISeriesApi<'Candlestick'> | null>(null);
    const graviton_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const pulse_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    // Latest doji: opening, closing and wick-tip levels carried to the current candle, dots on the tips.
    const doji_series_ref = React.useRef<Record<string, ISeriesApi<'Line'>> | null>(null);
    const doji_levels_ref = React.useRef<DojiLevelsPrimitive | null>(null);
    const last_view_key_ref = React.useRef('');
    const [show_digits, setShowDigits] = React.useState(false);
    const [v_scale, setVScale] = React.useState(1);
    const [panel_top, setPanelTop] = React.useState(0);
    const digits_ref = React.useRef<HTMLDivElement | null>(null);

    // How far down (as a fraction of the chart height) the digit circles reach.
    React.useLayoutEffect(() => {
        const panel = digits_ref.current;
        const container = container_ref.current;
        if (!show_digits || !panel || !container) {
            setPanelTop(0);
            return undefined;
        }
        const measure = () => {
            const height = container.clientHeight;
            if (!height) return;
            const bottom = panel.offsetTop + panel.offsetHeight + PANEL_GAP_PX;
            setPanelTop(Math.min(0.8, bottom / height));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(panel);
        observer.observe(container);
        return () => observer.disconnect();
    }, [show_digits]);

    React.useEffect(() => {
        const chart = chart_ref.current;
        if (!chart) return;
        try {
            chart
                .priceScale('right')
                .applyOptions({ autoScale: true, scaleMargins: getScaleMargins(v_scale, panel_top) });
        } catch {
            // price scale not ready yet
        }
    }, [v_scale, panel_top]);

    // Default zoom for this screen width, scrolled to the latest candle.
    const resetView = React.useCallback(() => {
        const chart = chart_ref.current;
        if (!chart) return;
        const width = container_ref.current?.clientWidth ?? 0;
        chart.timeScale().applyOptions({ barSpacing: getDefaultBarSpacing(width) });
        chart.timeScale().scrollToRealTime();
        setVScale(1);
        try {
            chart.priceScale('right').applyOptions({ autoScale: true });
        } catch {
            // price scale not ready yet
        }
    }, []);

    // ── Mount / unmount (once) ──
    React.useEffect(() => {
        const container = container_ref.current;
        if (!container) return undefined;

        const chart = createChart(container, {
            ...buildChartOptions(),
            timeScale: { ...buildChartOptions().timeScale, barSpacing: getDefaultBarSpacing(container.clientWidth) },
        });
        const candle_series = chart.addCandlestickSeries({
            upColor: readToken('--status-success', '#00c853'),
            downColor: readToken('--status-danger', '#ff5252'),
            borderUpColor: readToken('--status-success', '#00c853'),
            borderDownColor: readToken('--status-danger', '#ff5252'),
            wickUpColor: readToken('--status-success', '#00c853'),
            wickDownColor: readToken('--status-danger', '#ff5252'),
        });
        const graviton_series = chart.addLineSeries({
            color: '#ffb300',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            pointMarkersVisible: true,
            pointMarkersRadius: 1.5,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
            title: 'GRAVITON',
        });
        const pulse_series = chart.addLineSeries({
            color: '#00e5ff',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            pointMarkersVisible: true,
            pointMarkersRadius: 1.5,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
            title: 'PULSE',
        });

        // A level's price label on the axis; the line itself is drawn by the primitive below, out to the scale.
        const levelSeries = (color: string, title: string) =>
            chart.addLineSeries({
                color,
                lineVisible: false,
                crosshairMarkerVisible: false,
                lastValueVisible: true,
                priceLineVisible: false,
                priceScaleId: 'right',
                title,
            });
        // A dot (no line) on the exact price of a wick's tip.
        const tipDot = () =>
            chart.addLineSeries({
                color: DOJI_COLORS.tip,
                lineVisible: false,
                pointMarkersVisible: true,
                pointMarkersRadius: 4,
                crosshairMarkerVisible: false,
                lastValueVisible: false,
                priceLineVisible: false,
                priceScaleId: 'right',
            });
        doji_series_ref.current = {
            open: levelSeries(DOJI_COLORS.open, 'DOJI OPEN'),
            close: levelSeries(DOJI_COLORS.close, 'DOJI CLOSE'),
            high: levelSeries(DOJI_COLORS.tip, 'WICK HIGH'),
            low: levelSeries(DOJI_COLORS.tip, 'WICK LOW'),
            high_tip: tipDot(),
            low_tip: tipDot(),
            target: levelSeries(BREAKOUT_COLORS.up, 'TARGET'),
            invalid: levelSeries(BREAKOUT_COLORS.failed, 'FAILS AT'),
        };

        const doji_levels = new DojiLevelsPrimitive();
        candle_series.attachPrimitive(doji_levels);
        doji_levels_ref.current = doji_levels;

        chart_ref.current = chart;
        candle_series_ref.current = candle_series;
        graviton_series_ref.current = graviton_series;
        pulse_series_ref.current = pulse_series;

        return () => {
            chart.remove();
            chart_ref.current = null;
            candle_series_ref.current = null;
            graviton_series_ref.current = null;
            pulse_series_ref.current = null;
            doji_series_ref.current = null;
            doji_levels_ref.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Re-theme on dark/light toggle (reference: toggleTheme, lines 12189-12202) ──
    React.useEffect(() => {
        chart_ref.current?.applyOptions(buildChartOptions());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ui.is_dark_mode_on]);

    // ── Candle data + view-snap-on-asset-change (reference: updateChart, lines 12384-12419) ──
    React.useEffect(() => {
        const chart = chart_ref.current;
        const candle_series = candle_series_ref.current;
        if (!chart || !candle_series || !candle_history.length) return;

        const data = toCandleData(candle_history);
        const precision = getPricePrecision(candle_history, pip_size);
        const price_format = { type: 'price' as const, precision, minMove: 1 / 10 ** precision };
        candle_series.applyOptions({ priceFormat: price_format });
        graviton_series_ref.current?.applyOptions({ priceFormat: price_format });
        pulse_series_ref.current?.applyOptions({ priceFormat: price_format });
        Object.values(doji_series_ref.current ?? {}).forEach(series =>
            series.applyOptions({ priceFormat: price_format })
        );
        // No forced auto-fit here: it would undo the user's own vertical zoom on every tick.
        candle_series.setData(data);

        const view_key = `${symbol}|${granularity}`;
        if (last_view_key_ref.current !== view_key) {
            last_view_key_ref.current = view_key;
            resetView();
        }
    }, [candle_history, symbol, granularity, pip_size, resetView]);

    // ── Graviton overlay (reference: updateGraviton) ──
    React.useEffect(() => {
        const graviton_series = graviton_series_ref.current;
        if (!graviton_series) return;
        graviton_series.setData(indicator_visibility.graviton ? toLineData(graviton_data) : []);
    }, [graviton_data, indicator_visibility.graviton]);

    // ── Pulse overlay (reference: updatePulse) ──
    React.useEffect(() => {
        const pulse_series = pulse_series_ref.current;
        if (!pulse_series) return;
        pulse_series.setData(indicator_visibility.pulse ? toLineData(pulse_data) : []);
    }, [pulse_data, indicator_visibility.pulse]);

    // ── Latest 30-minute doji: its open, close and wick tips carried across to the price scale ──
    React.useEffect(() => {
        const series = doji_series_ref.current;
        if (!series) return;
        const now = candle_history.reduce((latest, c) => Math.max(latest, c.epoch), 0);
        const lines = show_doji ? latestDojiLines(doji_30m, now) : null;
        series.open.setData(lines ? toLevelData(lines.open) : []);
        series.close.setData(lines ? toLevelData(lines.close) : []);
        series.high.setData(lines ? toLevelData(lines.high) : []);
        series.low.setData(lines ? toLevelData(lines.low) : []);
        series.high_tip.setData(lines ? toLevelData(lines.high.slice(0, 1)) : []);
        series.low_tip.setData(lines ? toLevelData(lines.low.slice(0, 1)) : []);
        // Once the latest doji breaks out: its target, and the level a close across fails it, from the breakout on.
        const breakout = lines ? latest_breakout : undefined;
        const target_color = breakout ? BREAKOUT_COLORS[breakout.direction] : BREAKOUT_COLORS.up;
        series.target.applyOptions({ color: target_color });
        series.target.setData(
            breakout ? toLevelData([{ time: Math.max(breakout.time, now), value: breakout.target }]) : []
        );
        series.invalid.setData(
            breakout ? toLevelData([{ time: Math.max(breakout.time, now), value: breakout.invalid }]) : []
        );
        doji_levels_ref.current?.setLevels(
            lines
                ? [
                      { from: lines.high[0].time, price: lines.high[0].value, color: DOJI_COLORS.tip, dashed: true },
                      { from: lines.low[0].time, price: lines.low[0].value, color: DOJI_COLORS.tip, dashed: true },
                      { from: lines.open[0].time, price: lines.open[0].value, color: DOJI_COLORS.open },
                      { from: lines.close[0].time, price: lines.close[0].value, color: DOJI_COLORS.close },
                      ...(breakout
                          ? [
                                { from: breakout.time, price: breakout.target, color: target_color, dashed: true },
                                {
                                    from: breakout.time,
                                    price: breakout.invalid,
                                    color: BREAKOUT_COLORS.failed,
                                    dashed: true,
                                },
                            ]
                          : []),
                  ]
                : []
        );
    }, [doji_30m, latest_breakout, show_doji, candle_history]);

    // ── Doji breakouts: an arrow on each breakout candle in the history ──
    React.useEffect(() => {
        candle_series_ref.current?.setMarkers(
            show_doji ? toBreakoutMarkers(doji_breakouts, latest_doji?.frame_start) : []
        );
    }, [doji_breakouts, latest_doji, show_doji]);

    // ── Graviton×Pulse crossover markers (reference: _fireGravitonPulseSignal, line 12730) ──
    React.useEffect(() => {
        const pulse_series = pulse_series_ref.current;
        if (!pulse_series) return;
        pulse_series.setMarkers(toMarkers(chart_markers));
    }, [chart_markers]);

    return (
        <div className='signal-engine-chart'>
            <div ref={container_ref} className='signal-engine-chart__canvas' />
            {!candle_history.length && (
                <div className='signal-engine-chart__loading' role='status'>
                    <Localize i18n_default_text='Loading chart…' />
                </div>
            )}
            <div className='signal-engine-chart__zoom'>
                <button type='button' aria-label='Reset zoom' onClick={resetView}>
                    ⟲
                </button>
                <button
                    type='button'
                    aria-label='Show digit percentages'
                    aria-pressed={show_digits}
                    className={`signal-engine-chart__digits-toggle${
                        show_digits ? ' signal-engine-chart__digits-toggle--active' : ''
                    }`}
                    onClick={() => setShowDigits(value => !value)}
                >
                    0-9
                </button>
                <button
                    type='button'
                    aria-label='Mark the latest 30-minute doji'
                    aria-pressed={show_doji}
                    className={`signal-engine-chart__doji-toggle${
                        show_doji ? ' signal-engine-chart__doji-toggle--active' : ''
                    }`}
                    onClick={() => toggleIndicator('doji')}
                >
                    {localize('Doji')}
                </button>
            </div>
            {show_doji && candle_history.length > 0 && (
                <div className='signal-engine-chart__doji' role='status'>
                    {canFindDoji(granularity) ? (
                        <>
                            <span className='signal-engine-chart__doji-row'>
                                <strong>{localize('Latest doji 30m')}</strong>
                                <span>
                                    {latest_doji
                                        ? formatHalfHour(latest_doji.frame_start)
                                        : localize('none in the loaded history')}
                                </span>
                            </span>
                            {latest_doji && (
                                <span className='signal-engine-chart__doji-row'>{breakoutState(latest_breakout)}</span>
                            )}
                            {doji_breakouts.length > 0 && (
                                <span className='signal-engine-chart__doji-row'>
                                    {localize('1:1 hits')} {tallyText('▲', breakout_tally.up)}{' '}
                                    {tallyText('▼', breakout_tally.down)}
                                    <span className='signal-engine-chart__doji-note'>
                                        {localize('coin flip = 50%')}
                                    </span>
                                </span>
                            )}
                        </>
                    ) : (
                        localize('Doji 30m: pick a time frame of 30 min or less')
                    )}
                </div>
            )}
            {!show_digits && candle_history.length > 0 && (
                <SmartStatus tuning={smart_tuning} regime={smart_regime} last={last_smart_signal} />
            )}
            {show_digits && (
                <div ref={digits_ref} className='signal-engine-chart__digits-wrap'>
                    <DigitCircles />
                </div>
            )}
        </div>
    );
});

export default SignalEngineChart;
