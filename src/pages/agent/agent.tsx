import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { DBOT_TABS } from '@/constants/bot-contents';
import { api_base } from '@/external/bot-skeleton';
import useActiveSymbols from '@/hooks/useActiveSymbols';
import { useStore } from '@/hooks/useStore';
import { averagePcts, signalText, TDigitGroup } from '@/utils/agent/average-analysis';
import { allWindowPcts, ROLLING_WINDOWS, stepDeltas, TRollingWindow, WINDOW_COLORS } from '@/utils/agent/digit-windows';
import { TDigitContract } from '@/utils/agent/even-odd-bot';
import { openRiskManagerBot } from '@/utils/agent/open-risk-manager';
import { DB_WINDOWS } from '@/utils/agent-db/record';
import { TickRecorder } from '@/utils/agent-db/recorder';
import { getAgentStore } from '@/utils/agent-db/store';
import type { TCopilotSnapshot } from '@/utils/copilot/analyst';
import { copilotChat, useCopilotChat } from '@/utils/copilot/chat-store';
import { CopilotWatcher } from '@/utils/copilot/watch';
import { DerivStream } from '@/utils/deriv-websocket';
import { getCachedDigitSymbols, useDigitSymbols } from '@/utils/digit-markets';
import {
    DERIVED_MARKET,
    getFirstSymbolOfMarket,
    getMarketOfSymbol,
    getMarketOptions,
    getSymbolOptions,
} from '@/utils/market-options';
import {
    READY_TICKS,
    SOURCE_IDS,
    SOURCE_LABEL,
    TBrainPick,
    TBrainReport,
    VOTE_DEADBAND,
} from '@/utils/signal-brain/brain';
import { brainMemory } from '@/utils/signal-brain/memory';
import { scoreDigitContracts } from '@/utils/signal-brain/scanner-bridge';
import { BrainSession } from '@/utils/signal-brain/session';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { TFullHistoryTick } from '@/utils/signal-engine/types';
import {
    LabelPairedArrowRightToLineMdRegularIcon,
    LabelPairedChartLineUpDownMdRegularIcon,
    LabelPairedMagnifyingGlassMinusMdRegularIcon,
    LabelPairedMagnifyingGlassPlusMdRegularIcon,
    LabelPairedMessagesQuestionMdRegularIcon,
    LabelPairedPercentMdRegularIcon,
    LabelPairedTableLayoutMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';
import CopilotPanel from './copilot-panel';
import DataPanel from './data-panel';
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

// Digit bots open on Continuous Indices, which have every digit contract.
const SIGNAL_SUBMARKETS = ['random_index'];
// Continuous Indices by name (R_10…R_100, 1HZ10V…), so a signal is not locked while the market list is still loading.
const CONTINUOUS_INDEX = /^(R_\d+|1HZ\d+V)$/;
const isJumpIndex = (symbol: string, submarket?: string) => submarket === 'jump_index' || /^JD\d+$/.test(symbol);
// The Agent trades digit contracts only, so it lists the markets Deriv offers them on (useDigitSymbols asks Deriv);
// until that answer is in, Continuous Indices, which always offer them. Never Jump Indices.
const isDigitSymbol = (symbol: string, digit_symbols: Set<string> | null, submarket?: string) => {
    if (!symbol || isJumpIndex(symbol, submarket)) return false;
    return digit_symbols ? digit_symbols.has(symbol) : CONTINUOUS_INDEX.test(symbol);
};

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
    tone?: 'even' | 'odd' | 'ai';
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

// Short pick for the rail badge: "ODD", "O3", "U6", "M4", "D7".
const shortPick = (p: Pick<TBrainPick, 'contract' | 'barrier'>) =>
    p.barrier === null ? (p.contract === 'DIGITEVEN' ? 'EVEN' : 'ODD') : `${p.contract.charAt(5)}${p.barrier}`;

const toneOf = (p: Pick<TBrainPick, 'contract'> | null) =>
    p?.contract === 'DIGITEVEN' ? 'even' : p?.contract === 'DIGITODD' ? 'odd' : p ? 'ai' : undefined;

// Which side the past record counts: the side that led at the time, or the other side.
const sideText = (p: TBrainPick) =>
    p.forecast.mode === 'balance' ? localize('the other side') : localize('the leading side');

const voteState = (value: number) => (value >= VOTE_DEADBAND ? 'yes' : value <= -VOTE_DEADBAND ? 'no' : 'none');

type TBrainPanelProps = {
    report: TBrainReport | null;
    is_ready: boolean;
    tick_count: number;
    can_trade: boolean;
    is_loading: boolean;
    has_error: boolean;
    onOpen: (pick: TBrainPick) => void;
    onClose: () => void;
};

// The AI node's details: one row per digit contract with the node's pick, its calibrated chance,
// and a chip per branch (green: for it, red: against it, grey: no view). "Open bot" opens the bot
// set to the pick once the node calls it ready.
const BrainPanel = ({
    report,
    is_ready,
    tick_count,
    can_trade,
    is_loading,
    has_error,
    onOpen,
    onClose,
}: TBrainPanelProps) => (
    <div className='agent-av' role='dialog' aria-label={localize('AI node')} data-testid='dt_agent_av'>
        <div className='agent-av__head'>
            <span className='agent-av__live' aria-hidden='true' />
            <b className='agent-av__title'>
                <Localize i18n_default_text='AI node' />
            </b>
            <span className='agent-av__sub'>{SOURCE_IDS.map(id => SOURCE_LABEL[id]).join(' · ')}</span>
            <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                ✕
            </button>
        </div>
        {!is_ready || !report ? (
            <p className='agent-av__note'>
                <Localize
                    i18n_default_text='Analysing… {{count}} / {{total}} ticks'
                    values={{ count: Math.min(tick_count, ROLLING_WINDOWS[0]), total: ROLLING_WINDOWS[0] }}
                />
            </p>
        ) : (
            <ul className='agent-av__list'>
                {report.picks.map(p => {
                    const ready = p.level === 'ready';
                    return (
                        <li
                            key={p.group}
                            className={classNames('agent-av__row', {
                                'agent-av__row--signal': p.is_candidate,
                                'agent-av__row--confirmed': ready,
                            })}
                            data-testid={`dt_agent_av_${p.group}`}
                        >
                            <span className='agent-av__name'>
                                <span className='agent-av__group'>
                                    {GROUP_TITLE[p.group]}{' '}
                                    <em
                                        className={`agent-av__mode agent-av__mode--${p.forecast.mode}`}
                                        title={
                                            p.forecast.mode === 'balance'
                                                ? localize('This asset has balanced back after setups like this')
                                                : localize('Following the side that leads')
                                        }
                                    >
                                        {p.forecast.mode === 'balance' ? localize('Balance') : localize('Follow')}
                                    </em>
                                </span>
                                <b className='agent-av__pick'>{signalText(p)}</b>
                            </span>
                            <span
                                className='agent-av__chance'
                                title={localize('Chance by the averages: {{raw}}% (fair {{fair}}%)', {
                                    raw: p.raw_chance.toFixed(1),
                                    fair: p.fair,
                                })}
                            >
                                {p.chance.toFixed(1)}%{' '}
                                <small title={localize('AI score: 50 is no view, 100 is every branch fully behind it')}>
                                    AI {p.score}
                                </small>
                            </span>
                            <button
                                type='button'
                                className='agent-av__open'
                                disabled={!ready || !can_trade || is_loading}
                                title={
                                    ready
                                        ? localize('Open the bot set to {{pick}}', { pick: signalText(p) })
                                        : p.is_candidate
                                          ? localize('Confirming: the call must hold for {{ticks}} ticks', {
                                                ticks: READY_TICKS,
                                            })
                                          : localize('Needs the Av rule and at least 3 branches behind it')
                                }
                                onClick={() => onOpen(p)}
                            >
                                {ready && <Localize i18n_default_text='Open bot' />}
                                {!ready && p.is_candidate && `${Math.min(p.held, READY_TICKS)}/${READY_TICKS}`}
                                {!p.is_candidate && p.level === 'watch' && <Localize i18n_default_text='Watch' />}
                                {p.level === 'wait' && <Localize i18n_default_text='Wait' />}
                            </button>
                            {/* The branches feeding the node, each coloured by its vote on this pick. */}
                            <span className='agent-av__align' aria-label={localize('Branches')}>
                                {p.votes.map(v => (
                                    <i
                                        key={v.id}
                                        className={`agent-av__win agent-av__win--${voteState(v.value)}`}
                                        title={v.note}
                                    >
                                        {SOURCE_LABEL[v.id]}
                                    </i>
                                ))}
                            </span>
                            {/* What came next after past setups like this one: the forecast the call rests on. */}
                            {p.forecast.samples > 0 && (
                                <span className='agent-av__forecast'>
                                    <Localize
                                        i18n_default_text='After {{n}} setups like this ({{phase}}), {{side}} came next {{rate}}% · fair {{fair}}%'
                                        values={{
                                            n: p.forecast.samples,
                                            phase:
                                                p.forecast.phase === 'rising'
                                                    ? localize('leader rising')
                                                    : localize('leader fading'),
                                            side: sideText(p),
                                            rate: p.forecast.rate.toFixed(1),
                                            fair: p.forecast.fair.toFixed(1),
                                        }}
                                    />
                                </span>
                            )}
                        </li>
                    );
                })}
            </ul>
        )}
        {!can_trade && (
            <p className='agent-av__note'>
                <Localize i18n_default_text='Deriv offers no digit contracts on this market.' />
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
    const all_symbols = useActiveSymbols();
    const digit_symbols = useDigitSymbols(all_symbols);
    const active_symbols = React.useMemo(
        () => all_symbols.filter(s => isDigitSymbol(s.symbol, digit_symbols, s.submarket)),
        [all_symbols, digit_symbols]
    );

    // Starts on the Bot Builder's / Charts' asset and follows the Bot Builder's market from then
    // on, as Charts does. The market dropdown follows the asset unless the user picks a market.
    const [symbol, setSymbol] = React.useState<string>(
        () =>
            [bot_builder_symbol, chart_store?.symbol].find(s => s && isDigitSymbol(s, getCachedDigitSymbols())) ||
            DEFAULT_SYMBOL
    );
    const [picked_market, setPickedMarket] = React.useState('');
    React.useEffect(() => {
        if (!bot_builder_symbol || !isDigitSymbol(bot_builder_symbol, digit_symbols)) return;
        setSymbol(bot_builder_symbol);
        setPickedMarket('');
    }, [bot_builder_symbol]); // eslint-disable-line react-hooks/exhaustive-deps
    // An asset Deriv turns out to offer no digits on is swapped for the first one in the list.
    React.useEffect(() => {
        if (active_symbols.length && !active_symbols.some(s => s.symbol === symbol)) {
            setSymbol(
                active_symbols.some(s => s.symbol === DEFAULT_SYMBOL) ? DEFAULT_SYMBOL : active_symbols[0].symbol
            );
            setPickedMarket('');
        }
    }, [active_symbols, symbol]);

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
    // The same ticks with prices, for the Scanner's scorer (one of the AI node's branches).
    const hist_ref = React.useRef<TFullHistoryTick[]>([]);

    // Subscribes to the symbol's live ticks (conflict-proof, see file header). Re-runs on symbol
    // change and on reconnect.
    React.useEffect(() => {
        setDigits([]);
        setTickSeq(0);
        hist_ref.current = [];
        const pipOf = (s: string) => (api_base.pip_sizes as Record<string, number>)?.[s] ?? 2;
        const stream = new DerivStream({
            symbol,
            tag: 'Agent',
            count: FETCH_COUNT,
            onTick: (tick, allTicks, pips) => {
                const pip = pips || pipOf(symbol);
                const recent = allTicks.slice(-MAX_BUFFER);
                hist_ref.current = toFullHistoryTicks(recent, pip);
                setDigits(recent.map(t => lastDigitOf(t.quote, pip)));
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

    // "Av": each digit's share averaged over every rolling window, shown in the digit boxes while
    // the AI node's panel is open.
    const avg_pcts = React.useMemo(() => averagePcts(ROLLING_WINDOWS.map(w => window_pcts[w])), [window_pcts]);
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

    // ── The AI node ──
    // One node runs every digit-signal logic (Av, stats, Δ lines, the Scanner's scorer and its own
    // self-check) on each new tick and combines them; see utils/signal-brain/brain.ts. What it learns
    // here is shared with the Scanner through brainMemory.
    const symbol_info = active_symbols.find(s => s.symbol === symbol);
    const can_signal = digit_symbols
        ? isDigitSymbol(symbol, digit_symbols)
        : symbol_info
          ? SIGNAL_SUBMARKETS.includes(symbol_info.submarket)
          : CONTINUOUS_INDEX.test(symbol);
    const session_ref = React.useRef<BrainSession | null>(null);
    // The tick database: one row per tick with every window's shares and shifts, the balance and
    // the AI node's future probabilities (resolved won / lost on the next tick). See utils/agent-db.
    const recorder_ref = React.useRef<TickRecorder | null>(null);
    // What the Copilot reads; filled in below on every render.
    const snapshot_ref = React.useRef<() => TCopilotSnapshot>();
    const stored_ref = React.useRef(0);
    // The Copilot's Watch mode: checks each new row and posts alerts to the chat (utils/copilot/watch.ts).
    const watcher_ref = React.useRef(new CopilotWatcher());
    const [report, setReport] = React.useState<TBrainReport | null>(null);
    React.useEffect(() => {
        session_ref.current = new BrainSession(symbol);
        recorder_ref.current = new TickRecorder(symbol, getAgentStore());
        stored_ref.current = 0;
        watcher_ref.current.reset();
        copilotChat.endSignal('asset');
        setReport(null);
    }, [symbol]);
    const brain_ready = digits.length >= ROLLING_WINDOWS[0];
    React.useEffect(() => {
        const session = session_ref.current;
        if (!tick_seq || !session || session.symbol !== symbol || digits.length < ROLLING_WINDOWS[0]) return;
        const next = session.update(digits, scoreDigitContracts(hist_ref.current));
        setReport(next);
        // The Copilot's 15-second signal: count this tick against the running one, then offer the
        // node's best pick as the next one.
        copilotChat.tickSignal(symbol, digits[digits.length - 1]);
        copilotChat.offerSignal(next.best, symbol, symbol_info?.display_name ?? symbol);
        const recorder = recorder_ref.current;
        const last = hist_ref.current[hist_ref.current.length - 1];
        if (recorder?.symbol === symbol && last) {
            const row = recorder.record({
                epoch: tick_seq,
                quote: last.price,
                digit: digits[digits.length - 1],
                window_pcts: DB_WINDOWS.map(w => window_pcts[w]),
                report: next,
            });
            if (row && copilotChat.get().watch_on && snapshot_ref.current) {
                const alerts = watcher_ref.current.check(recorder.recent);
                if (alerts.length) copilotChat.pushAlerts(alerts, { ...snapshot_ref.current(), report: next });
            }
            if (tick_seq % 50 === 0 || !stored_ref.current) recorder.count().then(n => (stored_ref.current = n));
        }
    }, [tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps
    const best = report?.best ?? null;
    const best_ready = best?.level === 'ready' ? best : null;
    const record = report ? brainMemory.record(symbol) : { wins: 0, losses: 0 };
    const forecast = best?.forecast;
    const modeText = (p: TBrainPick) => (p.forecast.mode === 'balance' ? localize('balance') : localize('follow'));
    const last_scan = brainMemory.lastScan(symbol);

    // One overlay panel at a time: the AI node, the Copilot or the database. While the AI node's
    // panel is open the digit boxes show the Av averages it reads.
    const [panel, setPanel] = React.useState<'brain' | 'copilot' | 'data' | null>(null);
    const show_avg = panel === 'brain';
    const togglePanel = (id: 'brain' | 'copilot' | 'data') => setPanel(p => (p === id ? null : id));
    const symbol_name = symbol_info?.display_name ?? symbol;
    // What the Copilot reads when asked: read fresh at the moment of the question.
    snapshot_ref.current = () => ({
        symbol,
        symbol_name,
        records: recorder_ref.current?.recent ?? [],
        report,
        stored_rows: Math.max(stored_ref.current, recorder_ref.current?.recent.length ?? 0),
    });
    const getSnapshot = React.useCallback(() => snapshot_ref.current!(), []);
    const { unread: copilot_unread, watch_on, signal: copilot_signal } = useCopilotChat();
    const live_signal = copilot_signal && !copilot_signal.done ? copilot_signal : null;

    // Opening a call loads the Universal Risk Manager in Bot Builder, set to the pick on this asset;
    // the user only changes the stake, or just presses Run. When Bot Builder already holds that bot,
    // the user's copy is edited instead, so the Run once at start values they set (stake, martingale,
    // take profit, stop loss…) stay as they are: only the asset, contract and prediction change.
    const [bot_status, setBotStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');
    const openDigitBot = async (contract: TDigitContract, barrier: number | null) => {
        if (!can_signal || bot_status === 'loading') return;
        setBotStatus('loading');
        try {
            await openRiskManagerBot({
                contract,
                barrier,
                symbol,
                market: symbol_info?.market ?? 'synthetic_index',
                submarket: symbol_info?.submarket ?? 'random_index',
            });
            setBotStatus('idle');
            setPanel(null);
            dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
        } catch (e) {
            setBotStatus('error');
            // eslint-disable-next-line no-console
            console.error('Failed to open the digit bot:', e);
        }
    };

    const box_pcts = show_avg ? avg_pcts : digit_freq;
    const box_hi = Math.max(...box_pcts);
    const box_lo = Math.min(...box_pcts);

    const rail_buttons: TRailButton[] = [
        {
            id: 'brain',
            label: best_ready
                ? localize('AI node: {{pick}} is ready. Open the details', { pick: signalText(best_ready) })
                : localize('AI node: every signal logic in one place'),
            icon: null,
            badge: best_ready ? shortPick(best_ready) : 'AI',
            // The coloured call badge only while the panel is closed; open, the button shows as active.
            tone: best_ready && !show_avg ? toneOf(best_ready) : undefined,
            is_pulsing: !!best_ready && !show_avg,
            onClick: () => togglePanel('brain'),
            is_active: show_avg,
        },
        {
            id: 'copilot',
            label: copilot_unread
                ? localize('AI Copilot: {{count}} new alerts', { count: copilot_unread })
                : watch_on
                  ? localize('AI Copilot: watching the data')
                  : localize('AI Copilot: ask about the data'),
            icon: <LabelPairedMessagesQuestionMdRegularIcon />,
            // While a signal runs, the button shows it (EVEN, ODD, O3…); otherwise the unread count.
            badge:
                panel === 'copilot'
                    ? undefined
                    : live_signal
                      ? shortPick(live_signal)
                      : copilot_unread
                        ? String(Math.min(copilot_unread, 99))
                        : undefined,
            tone:
                panel === 'copilot' ? undefined : live_signal ? toneOf(live_signal) : copilot_unread ? 'ai' : undefined,
            is_pulsing: panel !== 'copilot' && (!!live_signal || !!copilot_unread),
            onClick: () => togglePanel('copilot'),
            is_active: panel === 'copilot',
        },
        {
            id: 'data',
            label: localize('Database: every tick recorded'),
            icon: <LabelPairedTableLayoutMdRegularIcon />,
            onClick: () => togglePanel('data'),
            is_active: panel === 'data',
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

                {/* The AI node in one line: its best call, how its calls have done, and the Scanner's last
                    word on this asset. Tap for the details. */}
                {brain_ready && (
                    <button
                        type='button'
                        className={classNames('agent-signal', {
                            [`agent-signal--${toneOf(best)}`]: best,
                            'agent-signal--ready': best_ready,
                        })}
                        onClick={() => togglePanel('brain')}
                        aria-expanded={show_avg}
                        data-testid='dt_agent_signal'
                    >
                        <b className='agent-signal__side'>AI</b>
                        <span className='agent-signal__why'>
                            {!report && <Localize i18n_default_text='Starting the AI node…' />}
                            {report && best_ready && (
                                <Localize
                                    i18n_default_text='{{pick}} ready · {{mode}} · {{agree}}/{{total}} branches · {{chance}}%'
                                    values={{
                                        pick: signalText(best_ready),
                                        mode: modeText(best_ready),
                                        agree: best_ready.agree,
                                        total: best_ready.votes.length,
                                        chance: best_ready.chance.toFixed(1),
                                    }}
                                />
                            )}
                            {report && best && !best_ready && (
                                <Localize
                                    i18n_default_text='Watching {{pick}} · {{mode}} · {{agree}}/{{total}} branches'
                                    values={{
                                        pick: signalText(best),
                                        mode: modeText(best),
                                        agree: best.agree,
                                        total: best.votes.length,
                                    }}
                                />
                            )}
                            {report && !best && <Localize i18n_default_text='No call: the branches disagree' />}
                        </span>
                        <span className='agent-signal__stats'>
                            {best && forecast && forecast.samples > 0 ? (
                                <Localize
                                    i18n_default_text='Past: {{side}} came next {{rate}}% of {{n}} like this (fair {{fair}}%)'
                                    values={{
                                        side: sideText(best),
                                        rate: forecast.rate.toFixed(0),
                                        n: forecast.samples,
                                        fair: forecast.fair.toFixed(0),
                                    }}
                                />
                            ) : (
                                <Localize i18n_default_text='Learning how this market balances…' />
                            )}
                            {' · '}
                            <Localize
                                i18n_default_text='Live: {{wins}}–{{losses}}'
                                values={{ wins: record.wins, losses: record.losses }}
                            />
                            {last_scan && (
                                <>
                                    {' · '}
                                    <Localize i18n_default_text='Scanner: {{text}}' values={{ text: last_scan.text }} />
                                </>
                            )}
                        </span>
                        {bot_status === 'error' && (
                            <span className='agent-signal__error' role='alert'>
                                <Localize i18n_default_text='Could not open the bot. Please try again.' />
                            </span>
                        )}
                    </button>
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
                <BrainPanel
                    report={report}
                    is_ready={brain_ready}
                    tick_count={digits.length}
                    can_trade={can_signal}
                    is_loading={bot_status === 'loading'}
                    has_error={bot_status === 'error'}
                    onOpen={p => openDigitBot(p.contract, p.barrier)}
                    onClose={() => setPanel(null)}
                />
            )}
            {panel === 'copilot' && (
                <CopilotPanel
                    getSnapshot={getSnapshot}
                    onClose={() => setPanel(null)}
                    onOpenBot={sig => openDigitBot(sig.contract, sig.barrier)}
                    can_trade={can_signal}
                    is_loading={bot_status === 'loading'}
                />
            )}
            {panel === 'data' && (
                <DataPanel
                    recorder={recorder_ref.current}
                    symbol_name={symbol_name}
                    tick_seq={tick_seq}
                    onClose={() => setPanel(null)}
                />
            )}
        </div>
    );
});

export default Agent;
