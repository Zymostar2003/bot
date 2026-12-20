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
import { PATTERN_LABEL, TCandleReport, TCandleSignal } from '@/utils/signal-engine/candle-reader';
import { frameLabel, TDojiFrameCandle } from '@/utils/signal-engine/doji-frames';
import { TRegime, TSmartSignal, TSmartTuning } from '@/utils/signal-engine/smart-lines';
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

// The doji table's last column: doji, or which way the frame candle is going.
const DOJI_STATE_TEXT: Record<TDojiFrameCandle['state'], string> = {
    doji: localize('Doji'),
    rise: `▲ ${localize('Rise')}`,
    fall: `▼ ${localize('Fall')}`,
};

const toMarkers = (markers: TChartMarker[]): SeriesMarker<Time>[] =>
    [...markers]
        .sort((a, b) => a.time - b.time)
        .map(m => ({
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

const CANDLE_SKIP: Record<string, string> = {
    'Choppy market': localize('choppy'),
    'Against higher frames': localize('against the higher frames'),
    'Not enough history': localize('learning'),
    'Low confidence': localize('low confidence'),
    'Higher-frame dojis': localize('waiting on higher-frame dojis'),
    'Against the doji breakout': localize('against the doji breakout'),
};

const signed = (n: number, digits = 2) => `${n > 0 ? '+' : ''}${n.toFixed(digits)}`;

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
    auto,
}: {
    tuning: TSmartTuning | null;
    regime: TRegime | null;
    last: TSmartSignal | null;
    auto: boolean;
}) => {
    if (!tuning) {
        return (
            <span className='signal-engine-chart__smart-row'>
                <Localize i18n_default_text='Smart lines: learning this market…' />
            </span>
        );
    }
    const { config, crosses, hits } = tuning;
    const hit_rate = crosses ? Math.round((hits / crosses) * 100) : 0;
    return (
        <React.Fragment>
            <span className='signal-engine-chart__smart-row'>
                <strong>
                    {auto ? <Localize i18n_default_text='Smart' /> : <Localize i18n_default_text='Manual' />}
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
        </React.Fragment>
    );
};

const framesText = (frames: number[]) => frames.map(frameLabel).join(' · ');

const signalText = (signal: TCandleSignal) => {
    const arrow = signal.dir === 'RISE' ? '▲' : '▼';
    const conf = Math.round(signal.confidence * 100);
    const what =
        signal.kind === 'breakout'
            ? localize('Doji breakout ({{frames}})', { frames: framesText(signal.doji_frames) })
            : localize('Cross');
    if (signal.fired) {
        return localize('Last: {{what}} {{arrow}} {{dir}} {{conf}}% ({{n}} before)', {
            what,
            arrow,
            dir: signal.dir,
            conf,
            n: signal.similar,
        });
    }
    return localize('Skipped {{what}} {{arrow}} {{dir}} {{conf}}% · {{reason}}', {
        what,
        arrow,
        dir: signal.dir,
        conf,
        reason: CANDLE_SKIP[signal.reason] ?? signal.reason,
    });
};

// The higher-frame dojis: which 10 m+ frames show one, the zone they make, and whether the market is waiting on it.
const DojiRow = ({ report, price }: { report: TCandleReport; price: (value: number) => string }) => {
    const doji = report.doji;
    if (!doji) return null;
    return (
        <span
            className={`signal-engine-chart__smart-row signal-engine-chart__doji-zone${
                doji.indecision ? ' signal-engine-chart__doji-zone--waiting' : ''
            }`}
        >
            <strong>
                <Localize i18n_default_text='Dojis' />
            </strong>
            {doji.frames.length ? framesText(doji.frames) : localize('none on 10m and up')}
            {doji.zone &&
                ` · ${localize('zone {{low}}–{{high}}', { low: price(doji.zone.low), high: price(doji.zone.high) })}`}
            {doji.indecision && ` · ${localize('waiting for a breakout')}`}
        </span>
    );
};

// Candle Reader: which side the fast line is on, its last signal (a cross or a doji breakout; fired or skipped, and
// why), how its signals did here, the higher-frame dojis, and the newest candle's patterns and features.
const CandleStatus = ({ report, price }: { report: TCandleReport | null; price: (value: number) => string }) => {
    const read = report?.last;
    if (!report || !read) {
        return (
            <span className='signal-engine-chart__smart-row'>
                <Localize i18n_default_text='Candles: reading this market…' />
            </span>
        );
    }
    const { record, side, signal } = report;
    const f = read.features;
    const frames = read.frames;
    return (
        <React.Fragment>
            <span
                className={`signal-engine-chart__smart-row signal-engine-chart__candle-read${
                    signal?.fired ? ` signal-engine-chart__candle-read--${signal.dir.toLowerCase()}` : ''
                }`}
            >
                <strong>
                    <Localize i18n_default_text='Candles' />
                </strong>
                {side === 'RISE' && localize('▲ fast above slow')}
                {side === 'FALL' && localize('▼ fast below slow')}
                {signal && ` · ${signalText(signal)}`}
                <span className={`signal-engine-chart__regime signal-engine-chart__regime--${read.regime}`}>
                    {REGIME_LABEL[read.regime]}
                </span>
                {record.n > 0 &&
                    localize('{{rate}}% right ({{n}})', {
                        rate: Math.round((record.hits / record.n) * 100),
                        n: record.n,
                    })}
            </span>
            <DojiRow report={report} price={price} />
            <span className='signal-engine-chart__smart-row signal-engine-chart__candle-features'>
                {read.patterns.length > 0 && (
                    <strong>{read.patterns.map(p => localize(PATTERN_LABEL[p])).join(', ')}</strong>
                )}
                {localize('Body {{body}}%', { body: Math.round(f.body_share * 100) })}
                {` · ${localize('Wicks {{bias}}', { bias: signed(f.wick_bias) })}`}
                {` · ${localize('Move {{move}} ATR', { move: signed(f.move_atr, 1) })}`}
                {` · ${localize('Overlap {{overlap}}%', { overlap: Math.round(f.overlap * 100) })}`}
                {frames.total > 0 &&
                    ` · ${localize('Frames ▲{{rise}} ▼{{fall}}', { rise: frames.rise, fall: frames.fall })}`}
            </span>
        </React.Fragment>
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
        doji_frame_candles,
        candle_report,
        candle_lines,
        candle_markers,
        toggleIndicator,
    } = signal_engine;
    const show_doji = indicator_visibility.doji;
    const show_candles = indicator_visibility.candles;
    const price_precision = getPricePrecision(candle_history, pip_size);
    const price = (value: number) => value.toFixed(price_precision);

    const container_ref = React.useRef<HTMLDivElement | null>(null);
    const chart_ref = React.useRef<IChartApi | null>(null);
    const candle_series_ref = React.useRef<ISeriesApi<'Candlestick'> | null>(null);
    const graviton_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const pulse_series_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const candle_fast_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
    const candle_slow_ref = React.useRef<ISeriesApi<'Line'> | null>(null);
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

        chart_ref.current = chart;
        candle_series_ref.current = candle_series;
        // Candle Reader: solid lines, so they never look like the dotted Graviton and Pulse.
        const candle_line = (color: string, title: string) =>
            chart.addLineSeries({
                color,
                lineWidth: 2,
                lineStyle: LineStyle.Solid,
                crosshairMarkerVisible: false,
                lastValueVisible: true,
                priceLineVisible: false,
                priceScaleId: 'right',
                title,
            });
        candle_slow_ref.current = candle_line('#db2777', 'C-SLOW');
        candle_fast_ref.current = candle_line('#2563eb', 'C-FAST');
        graviton_series_ref.current = graviton_series;
        pulse_series_ref.current = pulse_series;

        return () => {
            chart.remove();
            chart_ref.current = null;
            candle_series_ref.current = null;
            graviton_series_ref.current = null;
            pulse_series_ref.current = null;
            candle_fast_ref.current = null;
            candle_slow_ref.current = null;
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
        candle_fast_ref.current?.applyOptions({ priceFormat: price_format });
        candle_slow_ref.current?.applyOptions({ priceFormat: price_format });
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

    // ── Candle Reader lines ──
    React.useEffect(() => {
        const fast = candle_fast_ref.current;
        const slow = candle_slow_ref.current;
        if (!fast || !slow) return;
        fast.setData(show_candles ? toLineData(candle_lines.fast) : []);
        slow.setData(show_candles ? toLineData(candle_lines.slow) : []);
    }, [candle_lines, show_candles]);

    // ── Candle Reader: the higher-frame doji zone, as two dashed price lines ──
    const doji_zone = show_candles ? candle_report?.doji?.zone : null;
    const zone_key = doji_zone ? `${doji_zone.low}|${doji_zone.high}|${doji_zone.frames.join(',')}` : '';
    React.useEffect(() => {
        const candle_series = candle_series_ref.current;
        if (!candle_series || !doji_zone) return undefined;
        const frames = framesText(doji_zone.frames);
        const line = (value: number, title: string) =>
            candle_series.createPriceLine({
                price: value,
                color: '#a21caf',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: true,
                title,
            });
        const lines = [line(doji_zone.high, `DOJI H ${frames}`), line(doji_zone.low, `DOJI L ${frames}`)];
        return () => lines.forEach(price_line => candle_series.removePriceLine(price_line));
    }, [zone_key]); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Graviton×Pulse crossover markers (reference: _fireGravitonPulseSignal, line 12730) ──
    React.useEffect(() => {
        const pulse_series = pulse_series_ref.current;
        if (!pulse_series) return;
        pulse_series.setMarkers(toMarkers(show_candles ? [...chart_markers, ...candle_markers] : chart_markers));
    }, [chart_markers, candle_markers, show_candles]);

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
                    aria-label='Show the doji table: high, open, low and close on every frame'
                    aria-pressed={show_doji}
                    className={`signal-engine-chart__doji-toggle${
                        show_doji ? ' signal-engine-chart__doji-toggle--active' : ''
                    }`}
                    onClick={() => toggleIndicator('doji')}
                >
                    {localize('Doji')}
                </button>
                <button
                    type='button'
                    aria-label={localize(
                        'Show the Candle Reader: two lines that read the candles, their crosses and doji breakouts'
                    )}
                    aria-pressed={show_candles}
                    className={`signal-engine-chart__candles-toggle${
                        show_candles ? ' signal-engine-chart__candles-toggle--active' : ''
                    }`}
                    onClick={() => toggleIndicator('candles')}
                >
                    {localize('Candles')}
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
            {show_settings && <LineSettingsPanel onClose={closeSettings} />}
            {show_doji && doji_frame_candles.length > 0 && (
                <table
                    className='signal-engine-chart__doji'
                    aria-label={localize('Doji: the candle forming now on each frame')}
                >
                    <thead>
                        <tr>
                            <th scope='col'>{localize('Frame')}</th>
                            <th scope='col'>{localize('High')}</th>
                            <th scope='col'>{localize('Open')}</th>
                            <th scope='col'>{localize('Low')}</th>
                            <th scope='col'>{localize('Close')}</th>
                            <th scope='col'>{localize('Doji')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {doji_frame_candles.map(candle => (
                            <tr key={candle.frame} className={`signal-engine-chart__doji-row--${candle.state}`}>
                                <th scope='row'>{frameLabel(candle.frame)}</th>
                                <td>{price(candle.high)}</td>
                                <td>{price(candle.open)}</td>
                                <td>{price(candle.low)}</td>
                                <td>{price(candle.close)}</td>
                                <td className='signal-engine-chart__doji-state'>{DOJI_STATE_TEXT[candle.state]}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {!show_digits && candle_history.length > 0 && (
                <div className='signal-engine-chart__smart' role='status'>
                    <SmartStatus
                        tuning={smart_tuning}
                        regime={smart_regime}
                        last={last_smart_signal}
                        auto={signal_engine.line_settings.auto}
                    />
                    {show_candles && <CandleStatus report={candle_report} price={price} />}
                </div>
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
