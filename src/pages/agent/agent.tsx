import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { api_base } from '@/external/bot-skeleton';
import useActiveSymbols from '@/hooks/useActiveSymbols';
import { useStore } from '@/hooks/useStore';
import { allWindowPcts, ROLLING_WINDOWS, stepDeltas, TRollingWindow, WINDOW_COLORS } from '@/utils/agent/digit-windows';
import { DerivStream } from '@/utils/deriv-websocket';
import {
    DERIVED_MARKET,
    getFirstSymbolOfMarket,
    getMarketOfSymbol,
    getMarketOptions,
    getSymbolOptions,
} from '@/utils/market-options';
import {
    LabelPairedArrowRightToLineMdRegularIcon,
    LabelPairedChartLineUpDownMdRegularIcon,
    LabelPairedMagnifyingGlassMinusMdRegularIcon,
    LabelPairedMagnifyingGlassPlusMdRegularIcon,
    LabelPairedPercentMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';
import './agent.scss';

// Live digit-flow graph. Deliberately does NOT go through a fresh TicksService instance: that
// always sends ticks_history{subscribe:1}, which the API rejects with "AlreadySubscribed" whenever
// another always-on store (e.g. Smart Analysis) already holds that symbol's stream on the shared
// connection — which left 1-second (1HZ) symbols permanently stuck on the loading message. Instead
// we (1) fetch history WITHOUT subscribing (never conflicts), (2) try to subscribe but tolerate
// AlreadySubscribed, and (3) read live ticks off the shared api_base.onMessage() stream — so it
// works whether or not the symbol is already subscribed elsewhere.

const DEFAULT_SYMBOL = 'R_10';
const TICK_OPTIONS = [
    { text: '120', value: '120' },
    { text: '500', value: '500' },
    { text: '1000', value: '1000' },
];

const WINDOW = 20; // minimum ticks before the digit trail is shown
const FETCH_COUNT = 1100; // history depth pulled up front (covers the 1000-tick view + window)
const MAX_BUFFER = 1200; // digits kept in memory

// Digit-trail panel: the line's HEIGHT follows each digit's percentage strength (its share over the
// selected rolling window: last 1000, 500, 300, 100 or 50 ticks) rather than the fixed 0-9 value —
// so frequent digits ride high, rare ones low. Each tick gets a fixed horizontal slot (zoomable from
// the left rail) so labels have room; the track scrolls horizontally, auto-following the newest
// tick but letting you scroll back through history. Each point's label rides above the line as
// "digit (%)".
const TRAIL_MAX = 250; // most recent ticks kept in the scrollable trail
const ZOOM_STEPS = [36, 48, 60, 80, 100]; // horizontal px per tick
const DEFAULT_ZOOM = 2; // 60px
const DVB_H = 240;
const DVB_PAD = 24; // vertical breathing room so the strength line never touches the top/bottom walls
const DELTA_H = 120; // Δ lines panel viewBox height
const DELTA_PAD = 10;

const lastDigitOf = (price: number, pip: number): number => parseInt(Number(price).toFixed(pip).slice(-1), 10);

const fmtDelta = (delta: number) => `${delta >= 0 ? '▲' : '▼'}${Math.abs(delta).toFixed(1)}`;

type TRailButton = {
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    is_active?: boolean;
    is_disabled?: boolean;
};

// Narrow icon rail down the left edge, like the Bot Builder's toolbar on phones.
const AgentRail = ({ buttons }: { buttons: TRailButton[] }) => (
    <nav className='agent-rail' aria-label={localize('Agent tools')}>
        {buttons.map(b => (
            <button
                key={b.id}
                type='button'
                className={classNames('agent-rail__btn', { 'agent-rail__btn--active': b.is_active })}
                title={b.label}
                aria-label={b.label}
                aria-pressed={b.is_active}
                disabled={b.is_disabled}
                onClick={b.onClick}
                data-testid={`dt_agent_rail_${b.id}`}
            >
                {b.icon}
            </button>
        ))}
    </nav>
);

const Agent = observer(() => {
    const { dashboard, chart_store } = useStore();
    const bot_builder_symbol = dashboard?.bot_builder_symbol;
    const active_symbols = useActiveSymbols();

    // Starts on the Bot Builder's / Charts' asset and follows the Bot Builder's market from then
    // on, as Charts does. The market dropdown follows the asset unless the user picks a market.
    const [symbol, setSymbol] = React.useState<string>(
        () => bot_builder_symbol || chart_store?.symbol || DEFAULT_SYMBOL
    );
    const [picked_market, setPickedMarket] = React.useState('');
    React.useEffect(() => {
        if (!bot_builder_symbol) return;
        setSymbol(bot_builder_symbol);
        setPickedMarket('');
    }, [bot_builder_symbol]);

    const market = picked_market || getMarketOfSymbol(active_symbols, symbol) || DERIVED_MARKET;
    const market_options = React.useMemo(() => getMarketOptions(active_symbols), [active_symbols]);
    const symbol_options = React.useMemo(() => getSymbolOptions(active_symbols, market), [active_symbols, market]);

    const onMarketChange = (new_market: string) => {
        setPickedMarket(new_market);
        if (getMarketOfSymbol(active_symbols, symbol) !== new_market) {
            const first = getFirstSymbolOfMarket(active_symbols, new_market);
            if (first) setSymbol(first);
        }
    };
    const onSymbolChange = (new_symbol: string) => {
        setSymbol(new_symbol);
        setPickedMarket('');
    };

    const [tick_count, setTickCount] = React.useState(120);
    const [digits, setDigits] = React.useState<number[]>([]);

    // Subscribes to the symbol's live ticks (conflict-proof, see file header). Re-runs on symbol
    // change and on reconnect.
    React.useEffect(() => {
        setDigits([]);
        const pipOf = (s: string) => (api_base.pip_sizes as Record<string, number>)?.[s] ?? 2;
        const stream = new DerivStream({
            symbol,
            tag: 'Agent',
            count: FETCH_COUNT,
            onTick: (_tick, allTicks, pips) => {
                const pip = pips || pipOf(symbol);
                setDigits(allTicks.map(t => lastDigitOf(t.quote, pip)).slice(-MAX_BUFFER));
            },
        });
        stream.start();

        return () => {
            stream.destroy();
        };
    }, [symbol]);

    const [rolling_window, setRollingWindow] = React.useState<TRollingWindow>(1000);
    const [show_delta_lines, setShowDeltaLines] = React.useState(false);
    const [show_pct_labels, setShowPctLabels] = React.useState(true);
    const [zoom, setZoom] = React.useState(DEFAULT_ZOOM);
    const px_per_tick = ZOOM_STEPS[zoom];

    // Each digit's share (%) over every rolling window. The selected window is the "strength" that
    // drives the trail's vertical position and is shown in brackets on each label and above the graph.
    const window_pcts = React.useMemo(() => allWindowPcts(digits), [digits]);
    const digit_freq = window_pcts[rolling_window];
    const freq_hi = Math.max(...digit_freq);
    const freq_lo = Math.min(...digit_freq);
    // Map a strength% to a viewBox y, scaled to the current spread (padded) so the line uses the
    // height well without ever touching the top/bottom walls.
    const strengthY = React.useMemo(() => {
        const pad = Math.max((freq_hi - freq_lo) * 0.2, 0.5);
        const lo = freq_lo - pad;
        const span = freq_hi + pad - lo || 1;
        return (pct: number) => DVB_PAD + (1 - (pct - lo) / span) * (DVB_H - 2 * DVB_PAD);
    }, [freq_hi, freq_lo]);

    // Digit-trail over the last TRAIL_MAX ticks. x is the tick index (one viewBox unit per tick),
    // stretched to px_per_tick by the scroll track's CSS width; y is the digit's strength.
    const digit_view = React.useMemo(() => digits.slice(-Math.min(tick_count, TRAIL_MAX)), [digits, tick_count]);
    const trail_vb_w = Math.max(digit_view.length - 1, 1); // viewBox width in tick units
    const trail_px_w = Math.max(trail_vb_w * px_per_tick, 1); // scroll-track pixel width
    // One <line> per step so each segment can be coloured by the digit it arrives at (even = green,
    // odd = amber — matching the Even/Odd band colours).
    const trail_segments = React.useMemo(() => {
        const deltas = stepDeltas(digit_view, digit_freq);
        return deltas.map((delta, k) => {
            const i = k + 1;
            const d_prev = digit_view[i - 1];
            const d_cur = digit_view[i];
            return {
                x1: i - 1,
                y1: strengthY(digit_freq[d_prev]),
                x2: i,
                y2: strengthY(digit_freq[d_cur]),
                mid: i - 0.5,
                even: d_cur % 2 === 0,
                delta, // Δ strength vs previous, in the selected window
                changed: d_cur !== d_prev,
            };
        });
    }, [digit_view, digit_freq, strengthY]);

    // Δ lines panel: the same step-by-step Δ% in every rolling window, one line each, so you can see
    // how the move from one digit to the next reads in the long (1000) and short (50) windows.
    const delta_lines = React.useMemo(
        () => ROLLING_WINDOWS.map(w => ({ window: w, deltas: stepDeltas(digit_view, window_pcts[w]) })),
        [digit_view, window_pcts]
    );
    const delta_max = React.useMemo(
        () => Math.max(1, ...delta_lines.flatMap(l => l.deltas.map(Math.abs))),
        [delta_lines]
    );
    const deltaY = (delta: number) => DELTA_H / 2 - (delta / delta_max) * (DELTA_H / 2 - DELTA_PAD);

    // Auto-follow the newest tick, but only when the user is already parked near the right edge —
    // so scrolling back to inspect history isn't yanked forward on every incoming tick. The Δ lines
    // panel scrolls in step with the trail.
    const trail_scroll_ref = React.useRef<HTMLDivElement>(null);
    const delta_scroll_ref = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        const el = trail_scroll_ref.current;
        if (!el) return;
        const near_right = el.scrollWidth - el.clientWidth - el.scrollLeft < 48;
        if (near_right) el.scrollLeft = el.scrollWidth;
        if (delta_scroll_ref.current) delta_scroll_ref.current.scrollLeft = el.scrollLeft;
    }, [digit_view, px_per_tick, show_delta_lines]);
    const syncScroll = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
        if (from && to && Math.abs(to.scrollLeft - from.scrollLeft) > 1) to.scrollLeft = from.scrollLeft;
    };
    const jumpToLatest = () => {
        [trail_scroll_ref.current, delta_scroll_ref.current].forEach(el => {
            if (el) el.scrollLeft = el.scrollWidth;
        });
    };

    const ready = digits.length >= WINDOW;

    const rail_buttons: TRailButton[] = [
        {
            id: 'delta_lines',
            label: localize('Δ lines for every window'),
            icon: <LabelPairedChartLineUpDownMdRegularIcon />,
            onClick: () => setShowDeltaLines(v => !v),
            is_active: show_delta_lines,
        },
        {
            id: 'pct_labels',
            label: localize('Show percentages on the trail'),
            icon: <LabelPairedPercentMdRegularIcon />,
            onClick: () => setShowPctLabels(v => !v),
            is_active: show_pct_labels,
        },
        {
            id: 'zoom_in',
            label: localize('Zoom in'),
            icon: <LabelPairedMagnifyingGlassPlusMdRegularIcon />,
            onClick: () => setZoom(z => Math.min(z + 1, ZOOM_STEPS.length - 1)),
            is_disabled: zoom === ZOOM_STEPS.length - 1,
        },
        {
            id: 'zoom_out',
            label: localize('Zoom out'),
            icon: <LabelPairedMagnifyingGlassMinusMdRegularIcon />,
            onClick: () => setZoom(z => Math.max(z - 1, 0)),
            is_disabled: zoom === 0,
        },
        {
            id: 'latest',
            label: localize('Jump to the latest tick'),
            icon: <LabelPairedArrowRightToLineMdRegularIcon />,
            onClick: jumpToLatest,
        },
    ];

    return (
        <div className='agent'>
            <AgentRail buttons={rail_buttons} />

            <div className='agent__main'>
                <div className='agent__header'>
                    <SelectNative
                        className='agent__select'
                        list_items={market_options}
                        value={market}
                        should_show_empty_option={false}
                        placeholder={localize('Market')}
                        onChange={e => onMarketChange(e.target.value)}
                    />
                    <SelectNative
                        className='agent__select'
                        list_items={symbol_options}
                        value={symbol}
                        should_show_empty_option={false}
                        placeholder={localize('Asset')}
                        onChange={e => onSymbolChange(e.target.value)}
                    />
                    <SelectNative
                        className='agent__select agent__select--small'
                        list_items={TICK_OPTIONS}
                        value={String(tick_count)}
                        should_show_empty_option={false}
                        placeholder={localize('Ticks')}
                        onChange={e => setTickCount(Number(e.target.value))}
                    />
                </div>

                {/* Rolling window picker + each digit's share of that window. */}
                <div className='agent-window'>
                    <div className='agent-window__tabs' role='tablist' aria-label={localize('Rolling window')}>
                        {ROLLING_WINDOWS.map(w => (
                            <button
                                key={w}
                                type='button'
                                role='tab'
                                aria-selected={w === rolling_window}
                                className={classNames('agent-window__tab', {
                                    'agent-window__tab--active': w === rolling_window,
                                })}
                                onClick={() => setRollingWindow(w)}
                            >
                                {w}
                            </button>
                        ))}
                    </div>
                    <div className='agent-window__digits'>
                        {digit_freq.map((pct, d) => (
                            <div
                                key={d}
                                className={classNames('agent-window__digit', {
                                    'agent-window__digit--high': ready && pct === freq_hi,
                                    'agent-window__digit--low': ready && pct === freq_lo,
                                })}
                                data-testid={`dt_agent_digit_${d}`}
                            >
                                <b>{d}</b>
                                <span>{ready ? pct.toFixed(1) : '–'}</span>
                            </div>
                        ))}
                    </div>
                </div>

                <div className={classNames('agent__body', { 'agent__body--with-delta': show_delta_lines })}>
                    {!ready && (
                        <div className='agent-loading'>
                            <Localize i18n_default_text='Connecting to live ticks…' />
                        </div>
                    )}

                    {ready && (
                        <div className='agent-digits'>
                            <div
                                className='agent-digits__scroll'
                                ref={trail_scroll_ref}
                                onScroll={() => syncScroll(trail_scroll_ref.current, delta_scroll_ref.current)}
                            >
                                <div className='agent-digits__inner' style={{ width: `${trail_px_w}px` }}>
                                    <svg
                                        className='agent-digits__svg'
                                        viewBox={`0 0 ${trail_vb_w} ${DVB_H}`}
                                        preserveAspectRatio='none'
                                    >
                                        {trail_segments.map((s, i) => (
                                            <line
                                                key={i}
                                                className='agent-digits__seg'
                                                x1={s.x1}
                                                y1={s.y1}
                                                x2={s.x2}
                                                y2={s.y2}
                                                style={{ stroke: s.even ? '#22c55e' : '#f59e0b' }}
                                            />
                                        ))}
                                    </svg>
                                    {/* Label rides ABOVE the line at each point: "digit (% of the window)". */}
                                    {digit_view.map((d, i) => (
                                        <span
                                            key={i}
                                            className={`agent-digits__label${i === digit_view.length - 1 ? ' agent-digits__label--last' : ''}`}
                                            style={{
                                                left: `${((i / trail_vb_w) * 100).toFixed(3)}%`,
                                                top: `${((strengthY(digit_freq[d]) / DVB_H) * 100).toFixed(2)}%`,
                                                color: d % 2 === 0 ? '#22c55e' : '#f59e0b',
                                            }}
                                        >
                                            <b className='agent-digits__label-d'>{d}</b>
                                            {show_pct_labels && (
                                                <span className='agent-digits__label-pct'>
                                                    ({digit_freq[d].toFixed(1)}%)
                                                </span>
                                            )}
                                        </span>
                                    ))}
                                    {/* Horizontal Δ scale along the bottom: the strength change from the
                                        previous digit to this one. Only shown when the digit changes. */}
                                    {trail_segments.map((s, i) =>
                                        s.changed ? (
                                            <span
                                                key={i}
                                                className={`agent-digits__delta agent-digits__delta--${s.delta >= 0 ? 'up' : 'down'}`}
                                                style={{ left: `${((s.mid / trail_vb_w) * 100).toFixed(3)}%` }}
                                            >
                                                {fmtDelta(s.delta)}
                                            </span>
                                        ) : null
                                    )}
                                </div>
                            </div>
                            <span className='agent-digits__caption'>
                                <Localize
                                    i18n_default_text='DIGIT TRAIL · Y = % STRENGTH (LAST {{window}}) · Δ% BELOW · SCROLL ↔'
                                    values={{ window: rolling_window }}
                                />
                            </span>
                        </div>
                    )}

                    {ready && show_delta_lines && (
                        <div className='agent-delta' data-testid='dt_agent_delta_lines'>
                            <div className='agent-delta__legend'>
                                {delta_lines.map(l => {
                                    const last = l.deltas[l.deltas.length - 1] ?? 0;
                                    return (
                                        <span
                                            key={l.window}
                                            className='agent-delta__key'
                                            style={{ color: WINDOW_COLORS[l.window] }}
                                        >
                                            <i style={{ background: WINDOW_COLORS[l.window] }} />
                                            {l.window} {fmtDelta(last)}
                                        </span>
                                    );
                                })}
                            </div>
                            <div
                                className='agent-delta__scroll'
                                ref={delta_scroll_ref}
                                onScroll={() => syncScroll(delta_scroll_ref.current, trail_scroll_ref.current)}
                            >
                                <div className='agent-delta__inner' style={{ width: `${trail_px_w}px` }}>
                                    <svg
                                        className='agent-delta__svg'
                                        viewBox={`0 0 ${trail_vb_w} ${DELTA_H}`}
                                        preserveAspectRatio='none'
                                    >
                                        <line
                                            className='agent-delta__zero'
                                            x1={0}
                                            y1={DELTA_H / 2}
                                            x2={trail_vb_w}
                                            y2={DELTA_H / 2}
                                        />
                                        {delta_lines.map(l => (
                                            <polyline
                                                key={l.window}
                                                className='agent-delta__line'
                                                style={{ stroke: WINDOW_COLORS[l.window] }}
                                                points={l.deltas.map((v, k) => `${k + 0.5},${deltaY(v)}`).join(' ')}
                                            />
                                        ))}
                                    </svg>
                                </div>
                            </div>
                            <span className='agent-delta__caption'>
                                <Localize i18n_default_text='Δ% DIGIT TO DIGIT · ALL WINDOWS' />
                            </span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
});

export default Agent;
