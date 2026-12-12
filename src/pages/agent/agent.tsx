import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { DBOT_TABS } from '@/constants/bot-contents';
import { api_base } from '@/external/bot-skeleton';
import useActiveSymbols from '@/hooks/useActiveSymbols';
import { useStore } from '@/hooks/useStore';
import {
    analyseWindows,
    averagePcts,
    CONFIRM_TICKS,
    isConfirmed,
    MIN_EDGE,
    nextStreaks,
    signalText,
    TAverageSignal,
    TDigitGroup,
    TStreaks,
} from '@/utils/agent/average-analysis';
import { allWindowPcts, ROLLING_WINDOWS, stepDeltas, TRollingWindow, WINDOW_COLORS } from '@/utils/agent/digit-windows';
import { configureDigitBot, TDigitContract } from '@/utils/agent/even-odd-bot';
import { backtestSignal, evaluateSignal, isSupported, parityOf, TParity, TSignal } from '@/utils/agent/even-odd-signal';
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
    LabelPairedSignalMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';
import { DELTAPRIME_BOTS } from '../deltaprime-bots/bots';
import { loadBotIntoBuilder } from '../deltaprime-bots/open-bot';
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

// Even/Odd signal (see utils/agent/even-odd-signal.ts). Offered on Continuous Indices, which have
// Even/Odd contracts. A signal stays on screen for SIGNAL_HOLD_MS so there's time to tap it.
const SIGNAL_SUBMARKETS = ['random_index'];
const SIGNAL_HOLD_MS = 8000;
// The history check replays the rule over the ticks in memory (up to 1000), so it can only use
// windows up to 500 — the 1000 window needs more history than that.
const BACKTEST_WINDOWS = [500, 300, 100, 50];
const BACKTEST_MAX_WINDOW = 500;

type TActiveSignal = TSignal & { at: number };

const lastDigitOf = (price: number, pip: number): number => parseInt(Number(price).toFixed(pip).slice(-1), 10);

const fmtDelta = (delta: number) => `${delta >= 0 ? '▲' : '▼'}${Math.abs(delta).toFixed(1)}`;

type TRailButton = {
    id: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    is_active?: boolean;
    is_disabled?: boolean;
    /** Pulses to draw the eye, e.g. a fresh signal waiting to be tapped. */
    is_pulsing?: boolean;
    /** Short text shown instead of the icon. */
    badge?: string;
    tone?: 'even' | 'odd';
};

// Narrow icon rail down the left edge, like the Bot Builder's toolbar on phones.
const AgentRail = ({ buttons }: { buttons: TRailButton[] }) => (
    <nav className='agent-rail' aria-label={localize('Agent tools')}>
        {buttons.map(b => (
            <button
                key={b.id}
                type='button'
                className={classNames('agent-rail__btn', {
                    'agent-rail__btn--active': b.is_active,
                    'agent-rail__btn--pulse': b.is_pulsing,
                    [`agent-rail__btn--${b.tone}`]: b.tone,
                })}
                title={b.label}
                aria-label={b.label}
                aria-pressed={b.is_active}
                disabled={b.is_disabled}
                onClick={b.onClick}
                data-testid={`dt_agent_rail_${b.id}`}
            >
                {b.badge ? <span className='agent-rail__badge'>{b.badge}</span> : b.icon}
            </button>
        ))}
    </nav>
);

const GROUP_TITLE: Record<TDigitGroup, string> = {
    evenodd: 'Even/Odd',
    overunder: 'Over/Under',
    matchesdiffers: 'Matches/Differs',
};

type TAverageAnalysisProps = {
    signals: TAverageSignal[];
    streaks: TStreaks;
    is_ready: boolean;
    tick_count: number;
    can_trade: boolean;
    is_loading: boolean;
    has_error: boolean;
    onOpen: (signal: TAverageSignal) => void;
    onClose: () => void;
};

// Small popup shown with Av on: one row per digit contract with its best pick from the averages,
// the chance it gives, which windows agree with it, and how long it has held. "Open bot" opens
// the bot set to that pick once the signal is confirmed.
const AverageAnalysis = ({
    signals,
    streaks,
    is_ready,
    tick_count,
    can_trade,
    is_loading,
    has_error,
    onOpen,
    onClose,
}: TAverageAnalysisProps) => (
    <div className='agent-av' role='dialog' aria-label={localize('Average analysis')} data-testid='dt_agent_av'>
        <div className='agent-av__head'>
            <span className='agent-av__live' aria-hidden='true' />
            <b className='agent-av__title'>
                <Localize i18n_default_text='Av analysis' />
            </b>
            <span className='agent-av__sub'>
                <Localize i18n_default_text='1000 · 500 · 300 · 100 · 50' />
            </span>
            <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                ✕
            </button>
        </div>
        {!is_ready ? (
            <p className='agent-av__note'>
                <Localize
                    i18n_default_text='Analysing… {{count}} / {{total}} ticks'
                    values={{ count: Math.min(tick_count, ROLLING_WINDOWS[0]), total: ROLLING_WINDOWS[0] }}
                />
            </p>
        ) : (
            <ul className='agent-av__list'>
                {signals.map(s => {
                    const confirmed = isConfirmed(s, streaks);
                    const held = s.is_signal ? Math.min(streaks[s.group]?.count ?? 0, CONFIRM_TICKS) : 0;
                    return (
                        <li
                            key={s.group}
                            className={classNames('agent-av__row', {
                                'agent-av__row--signal': s.is_signal,
                                'agent-av__row--confirmed': confirmed,
                            })}
                            data-testid={`dt_agent_av_${s.group}`}
                        >
                            <span className='agent-av__name'>
                                <span className='agent-av__group'>{GROUP_TITLE[s.group]}</span>
                                <b className='agent-av__pick'>{signalText(s)}</b>
                            </span>
                            <span className='agent-av__chance'>
                                {s.chance.toFixed(1)}%{' '}
                                <small>
                                    {s.edge >= 0 ? '+' : ''}
                                    {s.edge.toFixed(1)}
                                </small>
                            </span>
                            <button
                                type='button'
                                className='agent-av__open'
                                disabled={!confirmed || !can_trade || is_loading}
                                title={
                                    confirmed
                                        ? localize('Open the bot set to {{pick}}', { pick: signalText(s) })
                                        : s.is_signal
                                          ? localize('Confirming: the signal must hold for {{ticks}} ticks', {
                                                ticks: CONFIRM_TICKS,
                                            })
                                          : localize('Needs +{{edge}} on the average and an edge in every window', {
                                                edge: MIN_EDGE[s.group],
                                            })
                                }
                                onClick={() => onOpen(s)}
                            >
                                {confirmed && <Localize i18n_default_text='Open bot' />}
                                {!confirmed && s.is_signal && `${held}/${CONFIRM_TICKS}`}
                                {!s.is_signal && <Localize i18n_default_text='Weak' />}
                            </button>
                            {/* Which windows agree with the pick: Av, then each window. */}
                            <span className='agent-av__align' aria-label={localize('Windows that agree')}>
                                <i
                                    className={classNames('agent-av__win', {
                                        'agent-av__win--ok': s.edge >= MIN_EDGE[s.group],
                                    })}
                                >
                                    Av
                                </i>
                                {ROLLING_WINDOWS.map((w, k) => (
                                    <i
                                        key={w}
                                        className={classNames('agent-av__win', {
                                            'agent-av__win--ok': (s.window_edges[k] ?? 0) > 0,
                                        })}
                                    >
                                        {w}
                                    </i>
                                ))}
                            </span>
                        </li>
                    );
                })}
            </ul>
        )}
        {!can_trade && (
            <p className='agent-av__note'>
                <Localize i18n_default_text='Digit bots open for Continuous Indices only.' />
            </p>
        )}
        {has_error && (
            <p className='agent-av__note agent-av__note--error' role='alert'>
                <Localize i18n_default_text='Could not open the bot. Please try again.' />
            </p>
        )}
    </div>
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
    // Epoch of the latest tick, so the signal watcher runs once per new tick (repeats are ignored).
    const [tick_seq, setTickSeq] = React.useState(0);

    // Subscribes to the symbol's live ticks (conflict-proof, see file header). Re-runs on symbol
    // change and on reconnect.
    React.useEffect(() => {
        setDigits([]);
        setTickSeq(0);
        const pipOf = (s: string) => (api_base.pip_sizes as Record<string, number>)?.[s] ?? 2;
        const stream = new DerivStream({
            symbol,
            tag: 'Agent',
            count: FETCH_COUNT,
            onTick: (tick, allTicks, pips) => {
                const pip = pips || pipOf(symbol);
                setDigits(allTicks.map(t => lastDigitOf(t.quote, pip)).slice(-MAX_BUFFER));
                setTickSeq(tick.epoch);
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

    // "Av": each digit's share averaged over every rolling window. While it's on, the digit boxes
    // show these averages and the analysis popup reads them.
    const [show_avg, setShowAvg] = React.useState(false);
    const avg_pcts = React.useMemo(() => averagePcts(ROLLING_WINDOWS.map(w => window_pcts[w])), [window_pcts]);
    const box_pcts = show_avg ? avg_pcts : digit_freq;
    const box_hi = Math.max(...box_pcts);
    const box_lo = Math.min(...box_pcts);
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

    // ── Even/Odd signal watcher ──
    const symbol_info = active_symbols.find(s => s.symbol === symbol);
    const can_signal = SIGNAL_SUBMARKETS.includes(symbol_info?.submarket ?? '');
    // History check: how the rule has done over the ticks in memory, re-run on every tick.
    const backtest = React.useMemo(
        () =>
            can_signal
                ? backtestSignal(digits, {
                      windows: BACKTEST_WINDOWS,
                      hot_window: Math.min(rolling_window, BACKTEST_MAX_WINDOW),
                  })
                : { samples: 0, wins: 0 },
        [can_signal, digits, rolling_window]
    );
    const [signal, setSignal] = React.useState<TActiveSignal | null>(null);
    // This session's live record: each signal is scored on the very next tick.
    const [record, setRecord] = React.useState({ wins: 0, losses: 0 });
    const pending_ref = React.useRef<{ side: TParity; seq: number } | null>(null);
    React.useEffect(() => {
        setSignal(null);
        setRecord({ wins: 0, losses: 0 });
        pending_ref.current = null;
    }, [symbol]);
    React.useEffect(() => {
        if (!tick_seq || !digits.length) return;
        const pending = pending_ref.current;
        if (pending && tick_seq > pending.seq) {
            const won = parityOf(digits[digits.length - 1]) === pending.side;
            setRecord(r => (won ? { ...r, wins: r.wins + 1 } : { ...r, losses: r.losses + 1 }));
            pending_ref.current = null;
        }
        if (!can_signal || digits.length < rolling_window) return;
        const found = evaluateSignal(digits, {
            windows: ROLLING_WINDOWS.filter(w => w <= digits.length),
            hot_window: rolling_window,
        });
        if (found && isSupported(backtest)) {
            setSignal({ ...found, at: Date.now() });
            pending_ref.current = { side: found.side, seq: tick_seq };
        }
    }, [tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps
    React.useEffect(() => {
        if (!signal) return undefined;
        const timer = setTimeout(() => setSignal(null), Math.max(0, signal.at + SIGNAL_HOLD_MS - Date.now()));
        return () => clearTimeout(timer);
    }, [signal]);

    // Tapping the signal opens the Universal Risk Manager in Bot Builder, set to trade the signalled
    // side on this asset; the user only changes the stake, or just presses Run.
    const [bot_status, setBotStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');
    // Loads the Universal Risk Manager set to one digit contract (and its barrier) on this asset,
    // then switches to Bot Builder.
    const openDigitBot = async (contract: TDigitContract, barrier: number | null) => {
        if (!symbol_info || bot_status === 'loading') return;
        const bot = DELTAPRIME_BOTS.find(b => b.id === 'universal-risk-manager');
        if (!bot) return;
        setBotStatus('loading');
        try {
            const xml = configureDigitBot(await bot.loadXml(), {
                contract,
                barrier,
                symbol,
                market: symbol_info.market,
                submarket: symbol_info.submarket,
            });
            await loadBotIntoBuilder(xml, `${bot.name} (${signalText({ contract, barrier })})`);
            setBotStatus('idle');
            setShowAvg(false);
            dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
        } catch (e) {
            setBotStatus('error');
            // eslint-disable-next-line no-console
            console.error('Failed to open the digit bot:', e);
        }
    };
    const openSignalBot = () => {
        if (signal) openDigitBot(signal.side === 'EVEN' ? 'DIGITEVEN' : 'DIGITODD', null);
    };

    // Av analysis: Even/Odd, Over/Under and Matches/Differs read from the averaged shares.
    const avg_signals = React.useMemo(() => analyseWindows(ROLLING_WINDOWS.map(w => window_pcts[w])), [window_pcts]);
    const avg_ready = digits.length >= ROLLING_WINDOWS[0];
    // Confirmation: on every new tick while Av is open, count how many ticks in a row each pick has
    // stayed a signal. Starts again when Av is opened or the asset changes.
    const [avg_streaks, setAvgStreaks] = React.useState<TStreaks>({});
    React.useEffect(() => {
        setAvgStreaks({});
    }, [show_avg, symbol]);
    React.useEffect(() => {
        if (show_avg && avg_ready && tick_seq) setAvgStreaks(prev => nextStreaks(prev, avg_signals));
    }, [tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps
    const backtest_rate = backtest.samples ? Math.round((backtest.wins / backtest.samples) * 100) : null;

    const rail_buttons: TRailButton[] = [
        {
            id: 'signal',
            label: signal
                ? localize('{{side}} signal: open the Universal Risk Manager set to {{side}}', { side: signal.side })
                : can_signal
                  ? localize('Waiting for an Even/Odd signal')
                  : localize('Even/Odd signals are for Continuous Indices'),
            icon: <LabelPairedSignalMdRegularIcon />,
            badge: signal ? signal.side : undefined,
            tone: signal ? (signal.side === 'EVEN' ? 'even' : 'odd') : undefined,
            is_pulsing: !!signal && bot_status !== 'loading',
            is_disabled: !signal || bot_status === 'loading',
            onClick: openSignalBot,
        },
        {
            id: 'average',
            label: localize('Av: average of all windows, with Even/Odd, Over/Under and Matches/Differs analysis'),
            icon: null,
            badge: 'Av',
            onClick: () => setShowAvg(v => !v),
            is_active: show_avg,
        },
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
                    <div
                        className={classNames('agent-window__digits', { 'agent-window__digits--avg': show_avg })}
                        aria-label={show_avg ? localize('Average share of every window') : undefined}
                    >
                        {box_pcts.map((pct, d) => (
                            <div
                                key={d}
                                className={classNames('agent-window__digit', {
                                    'agent-window__digit--high': ready && pct === box_hi,
                                    'agent-window__digit--low': ready && pct === box_lo,
                                })}
                                data-testid={`dt_agent_digit_${d}`}
                            >
                                <b>{d}</b>
                                <span>{ready ? pct.toFixed(1) : '–'}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Even/Odd signal status: the live signal, the history check and this session's record. */}
                {can_signal && ready && (
                    <div
                        className={classNames('agent-signal', {
                            [`agent-signal--${signal?.side.toLowerCase()}`]: signal,
                        })}
                        role='status'
                        data-testid='dt_agent_signal'
                    >
                        {signal ? (
                            <>
                                <b className='agent-signal__side'>{signal.side}</b>
                                <span className='agent-signal__why'>
                                    <Localize
                                        i18n_default_text='Δ lines agree (spread {{spread}}) · digit {{digit}} at {{share}}% · tap the signal on the left'
                                        values={{
                                            spread: signal.spread.toFixed(1),
                                            digit: signal.hot_digit,
                                            share: signal.hot_share.toFixed(1),
                                        }}
                                    />
                                </span>
                            </>
                        ) : (
                            <span className='agent-signal__why'>
                                <Localize i18n_default_text='Watching for an Even/Odd signal…' />
                            </span>
                        )}
                        <span className='agent-signal__stats'>
                            {backtest_rate === null ? (
                                <Localize i18n_default_text='History: no signals yet' />
                            ) : (
                                <Localize
                                    i18n_default_text='History: {{rate}}% of {{samples}}'
                                    values={{ rate: backtest_rate, samples: backtest.samples }}
                                />
                            )}
                            {' · '}
                            <Localize
                                i18n_default_text='Live: {{wins}}–{{losses}}'
                                values={{ wins: record.wins, losses: record.losses }}
                            />
                        </span>
                        {bot_status === 'error' && (
                            <span className='agent-signal__error' role='alert'>
                                <Localize i18n_default_text='Could not open the bot. Please try again.' />
                            </span>
                        )}
                    </div>
                )}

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

            {show_avg && (
                <AverageAnalysis
                    signals={avg_signals}
                    streaks={avg_streaks}
                    is_ready={avg_ready}
                    tick_count={digits.length}
                    can_trade={can_signal}
                    is_loading={bot_status === 'loading'}
                    has_error={bot_status === 'error'}
                    onOpen={s => openDigitBot(s.contract, s.barrier)}
                    onClose={() => setShowAvg(false)}
                />
            )}
        </div>
    );
});

export default Agent;
