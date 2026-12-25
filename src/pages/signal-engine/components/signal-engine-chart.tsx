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
import { calcTrendLine, TREND_PERIOD } from '@/utils/signal-engine/trend-line';
import { TCandle, TChartMarker } from '@/utils/signal-engine/types';
import { Localize, localize } from '@deriv-com/translations';
import LineSettingsPanel from './line-settings-panel';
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

const REJECTION_COLOR = '#d500f9';
const OPEN_COLOR = '#2962ff';
const GRAVITON_COLOR = '#ffb300';
const PULSE_COLOR = '#00e5ff';

// The names of the lines drawn, in small text at the chart's bottom left; only the lines shown are named.
const TREND_COLOR = 'var(--text-prominent)';
const LEGEND: {
    id: string;
    key: 'graviton' | 'pulse' | 'rejection' | 'open' | 'trend';
    color: string;
    dotted?: boolean;
    dashed?: boolean;
    label: () => string;
}[] = [
    { id: 'graviton', key: 'graviton', color: GRAVITON_COLOR, dotted: true, label: () => localize('Graviton') },
    { id: 'pulse', key: 'pulse', color: PULSE_COLOR, dotted: true, label: () => localize('Pulse') },
    { id: 'rejection', key: 'rejection', color: REJECTION_COLOR, label: () => localize('Pin bar / doji') },
    { id: 'open', key: 'open', color: OPEN_COLOR, label: () => localize('30-min open avg') },
    {
        id: 'trend',
        key: 'trend',
        color: TREND_COLOR,
        label: () => localize('Trend ({{candles}} candles)', { candles: TREND_PERIOD }),
    },
    { id: 'trend-band', key: 'trend', color: TREND_COLOR, dashed: true, label: () => localize('Outlier band') },
];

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

const toLineData = (points: { time: number; value: number }[]): LineData<Time>[] =>
    points
        .map(p => ({ time: p.time as UTCTimestamp, value: p.value }))
        .sort((a, b) => (a.time as number) - (b.time as number));

const toMarkers = (markers: TChartMarker[]): SeriesMarker<Time>[] =>
    [...markers]
        .sort((a, b) => a.time - b.time)
        .map(m => ({
            time: m.time as UTCTimestamp,
            position: m.position,
            color: m.color,
            shape: m.shape,
        }));

const DigitCircles = observer(() => {
    const { signal_engine } = useStore();
    return <DigitPercentCircles history={signal_engine.full_history} />;
});

const SignalEngineChart = observer(() => {
    const { signal_engine, ui } = useStore();
    const {
        symbol,
        granularity,
        pip_size,
        candle_history,
        graviton_data,
        pulse_data,
        rejection_data,
        open_data,
        chart_markers,
        indicator_visibility,
    } = signal_engine;

    const container_ref = React.useRef<HTMLDivElement | null>(null);
    const chart_ref = React.useRef<IChartApi | null>(null);
    const candle_series_ref = React.useRef<ISeriesApi<'Candlestick'> | null>(null);
    const graviton_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const pulse_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const rejection_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const open_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const trend_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const trend_upper_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const trend_lower_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const last_view_key_ref = React.useRef('');
    const [show_digits, setShowDigits] = React.useState(false);
    const [show_settings, setShowSettings] = React.useState(false);
    const closeSettings = React.useCallback(() => setShowSettings(false), []);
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
            color: GRAVITON_COLOR,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            pointMarkersVisible: true,
            pointMarkersRadius: 1.5,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
        });
        const pulse_series = chart.addLineSeries({
            color: PULSE_COLOR,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            pointMarkersVisible: true,
            pointMarkersRadius: 1.5,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
        });
        // Pin bar / doji line: solid, so it reads apart from the dotted Graviton and Pulse.
        const rejection_series = chart.addLineSeries({
            color: REJECTION_COLOR,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
        });
        // Open line: the 30-minute frame's open average, the pin bar / doji line's opposite.
        const open_series = chart.addLineSeries({
            color: OPEN_COLOR,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            crosshairMarkerVisible: false,
            lastValueVisible: true,
            priceLineVisible: false,
            priceScaleId: 'right',
        });

        // Trend line: a solid straight line in the text colour, its outlier band dashed on each side. No price labels,
        // so the axis keeps the labels the signal lines need.
        const trend_line_options = {
            color: readToken('--text-prominent', '#333333'),
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            priceScaleId: 'right',
        };
        const trend_series = chart.addLineSeries({
            ...trend_line_options,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
        });
        const trend_upper = chart.addLineSeries({ ...trend_line_options, lineWidth: 1, lineStyle: LineStyle.Dashed });
        const trend_lower = chart.addLineSeries({ ...trend_line_options, lineWidth: 1, lineStyle: LineStyle.Dashed });

        chart_ref.current = chart;
        candle_series_ref.current = candle_series;
        trend_series_ref.current = trend_series;
        trend_upper_ref.current = trend_upper;
        trend_lower_ref.current = trend_lower;
        graviton_series_ref.current = graviton_series;
        pulse_series_ref.current = pulse_series;
        rejection_series_ref.current = rejection_series;
        open_series_ref.current = open_series;

        return () => {
            chart.remove();
            chart_ref.current = null;
            candle_series_ref.current = null;
            graviton_series_ref.current = null;
            pulse_series_ref.current = null;
            rejection_series_ref.current = null;
            open_series_ref.current = null;
            trend_series_ref.current = null;
            trend_upper_ref.current = null;
            trend_lower_ref.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Re-theme on dark/light toggle (reference: toggleTheme, lines 12189-12202) ──
    React.useEffect(() => {
        chart_ref.current?.applyOptions(buildChartOptions());
        const trend_color = readToken('--text-prominent', '#333333');
        [trend_series_ref, trend_upper_ref, trend_lower_ref].forEach(ref =>
            ref.current?.applyOptions({ color: trend_color })
        );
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
        rejection_series_ref.current?.applyOptions({ priceFormat: price_format });
        open_series_ref.current?.applyOptions({ priceFormat: price_format });
        [trend_series_ref, trend_upper_ref, trend_lower_ref].forEach(ref =>
            ref.current?.applyOptions({ priceFormat: price_format })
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

    // ── Pin bar / doji line ──
    React.useEffect(() => {
        const rejection_series = rejection_series_ref.current;
        if (!rejection_series) return;
        rejection_series.setData(indicator_visibility.rejection ? toLineData(rejection_data) : []);
    }, [rejection_data, indicator_visibility.rejection]);

    // ── 30-minute open average ──
    React.useEffect(() => {
        const open_series = open_series_ref.current;
        if (!open_series) return;
        open_series.setData(indicator_visibility.open ? toLineData(open_data) : []);
    }, [open_data, indicator_visibility.open]);

    // ── Trend line, its outlier band, and the outlier candles (a dot above or below each) ──
    const trend = React.useMemo(
        () => (indicator_visibility.trend ? calcTrendLine(candle_history) : null),
        [candle_history, indicator_visibility.trend]
    );
    React.useEffect(() => {
        const candle_series = candle_series_ref.current;
        if (!candle_series) return;
        trend_series_ref.current?.setData(trend ? toLineData(trend.line) : []);
        trend_upper_ref.current?.setData(trend ? toLineData(trend.upper) : []);
        trend_lower_ref.current?.setData(trend ? toLineData(trend.lower) : []);
        const color = readToken('--text-prominent', '#333333');
        candle_series.setMarkers(
            (trend?.outliers ?? []).map(o => ({
                time: o.time as UTCTimestamp,
                position: o.above ? ('aboveBar' as const) : ('belowBar' as const),
                color,
                shape: 'circle' as const,
                size: 0.6,
            }))
        );
    }, [trend, ui.is_dark_mode_on]);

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
                    aria-label={localize('Pin bar and doji line')}
                    title={localize('Pin bar and doji line: while shown, a cross needs price on its side')}
                    aria-pressed={indicator_visibility.rejection}
                    className={`signal-engine-chart__rejection-toggle${
                        indicator_visibility.rejection ? ' signal-engine-chart__rejection-toggle--active' : ''
                    }`}
                    onClick={() => signal_engine.toggleIndicator('rejection')}
                >
                    ✚
                </button>
                <button
                    type='button'
                    aria-label={localize('30-minute open average')}
                    title={localize('30-minute open average: while shown, a cross needs price on its side')}
                    aria-pressed={indicator_visibility.open}
                    className={`signal-engine-chart__open-toggle${
                        indicator_visibility.open ? ' signal-engine-chart__open-toggle--active' : ''
                    }`}
                    onClick={() => signal_engine.toggleIndicator('open')}
                >
                    Open
                </button>
                <button
                    type='button'
                    aria-label={localize('Trend line')}
                    title={localize(
                        'Trend line: the straight line through the last {{candles}} candles; candles closing outside the dashed band are outliers',
                        { candles: TREND_PERIOD }
                    )}
                    aria-pressed={indicator_visibility.trend}
                    className={`signal-engine-chart__trend-toggle${
                        indicator_visibility.trend ? ' signal-engine-chart__trend-toggle--active' : ''
                    }`}
                    onClick={() => signal_engine.toggleIndicator('trend')}
                >
                    Trend
                </button>
                <button
                    type='button'
                    aria-label={localize('Graviton and Pulse settings')}
                    aria-expanded={show_settings}
                    className={`signal-engine-chart__settings-toggle${
                        show_settings ? ' signal-engine-chart__settings-toggle--active' : ''
                    }`}
                    onClick={() => setShowSettings(value => !value)}
                >
                    ⚙
                </button>
            </div>
            <ul className='signal-engine-chart__legend' aria-label={localize('Chart lines')}>
                {LEGEND.filter(line => indicator_visibility[line.key]).map(line => (
                    <li key={line.id}>
                        <span
                            className={`signal-engine-chart__legend-line${
                                line.dotted ? ' signal-engine-chart__legend-line--dotted' : ''
                            }${line.dashed ? ' signal-engine-chart__legend-line--dashed' : ''}`}
                            style={{ color: line.color }}
                        />
                        {line.label()}
                    </li>
                ))}
            </ul>
            {show_settings && <LineSettingsPanel onClose={closeSettings} />}
            {show_digits && (
                <div ref={digits_ref} className='signal-engine-chart__digits-wrap'>
                    <DigitCircles />
                </div>
            )}
        </div>
    );
});

export default SignalEngineChart;
