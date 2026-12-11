import React from 'react';
import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { api_base } from '@/external/bot-skeleton';
import useActiveSymbols from '@/hooks/useActiveSymbols';
import { useStore } from '@/hooks/useStore';
import { DerivStream } from '@/utils/deriv-websocket';
import {
    DERIVED_MARKET,
    getFirstSymbolOfMarket,
    getMarketOfSymbol,
    getMarketOptions,
    getSymbolOptions,
} from '@/utils/market-options';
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
    { text: localize('120 ticks'), value: '120' },
    { text: localize('500 ticks'), value: '500' },
    { text: localize('1000 ticks'), value: '1000' },
];

const WINDOW = 20; // minimum ticks before the digit trail is shown
const FETCH_COUNT = 1100; // history depth pulled up front (covers the 1000-tick view + window)
const MAX_BUFFER = 1200; // digits kept in memory

// Digit-trail panel: the line's HEIGHT follows each digit's percentage strength (its share over the
// last 1000 ticks) rather than the fixed 0-9 value — so frequent digits ride high, rare ones low.
// Each tick gets a fixed horizontal slot (TRAIL_PX_PER_TICK) so labels have room; the track scrolls
// horizontally, auto-following the newest tick but letting you scroll back through history. Each
// point's label rides above the line as "digit (%)".
const TRAIL_MAX = 250; // most recent ticks kept in the scrollable trail
const TRAIL_PX_PER_TICK = 60; // horizontal room per tick (label above + Δ% below)
const DVB_H = 240;
const DVB_PAD = 24; // vertical breathing room so the strength line never touches the top/bottom walls

const lastDigitOf = (price: number, pip: number): number => parseInt(Number(price).toFixed(pip).slice(-1), 10);

// Per-digit frequency (%) over an array of digits.
const digitPct = (arr: number[]): number[] => {
    const counts = new Array(10).fill(0);
    arr.forEach(d => {
        if (d >= 0 && d <= 9) counts[d] += 1;
    });
    const n = arr.length || 1;
    return counts.map(c => (c / n) * 100);
};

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

    // Each digit's share (%) over the last 1000 ticks — this is the "strength" that drives the trail's
    // vertical position and is shown in brackets on each label.
    const digit_freq_1000 = React.useMemo(() => digitPct(digits.slice(-1000)), [digits]);
    // Map a strength% to a viewBox y, scaled to the current spread (padded) so the line uses the
    // height well without ever touching the top/bottom walls.
    const strengthY = React.useMemo(() => {
        const lo0 = Math.min(...digit_freq_1000);
        const hi0 = Math.max(...digit_freq_1000);
        const pad = Math.max((hi0 - lo0) * 0.2, 0.5);
        const lo = lo0 - pad;
        const span = hi0 + pad - lo || 1;
        return (pct: number) => DVB_PAD + (1 - (pct - lo) / span) * (DVB_H - 2 * DVB_PAD);
    }, [digit_freq_1000]);

    // Digit-trail over the last TRAIL_MAX ticks. x is the tick index (one viewBox unit per tick),
    // stretched to TRAIL_PX_PER_TICK by the scroll track's CSS width; y is the digit's strength.
    const digit_view = React.useMemo(() => digits.slice(-Math.min(tick_count, TRAIL_MAX)), [digits, tick_count]);
    const trail_vb_w = Math.max(digit_view.length - 1, 1); // viewBox width in tick units
    const trail_px_w = Math.max(trail_vb_w * TRAIL_PX_PER_TICK, 1); // scroll-track pixel width
    // One <line> per step so each segment can be coloured by the digit it arrives at (even = green,
    // odd = amber — matching the Even/Odd band colours).
    const trail_segments = React.useMemo(() => {
        const n = digit_view.length;
        const segs: {
            x1: number;
            y1: number;
            x2: number;
            y2: number;
            mid: number;
            even: boolean;
            delta: number;
            changed: boolean;
        }[] = [];
        for (let i = 1; i < n; i++) {
            const d_prev = digit_view[i - 1];
            const d_cur = digit_view[i];
            segs.push({
                x1: i - 1,
                y1: strengthY(digit_freq_1000[d_prev]),
                x2: i,
                y2: strengthY(digit_freq_1000[d_cur]),
                mid: i - 0.5,
                even: d_cur % 2 === 0,
                delta: digit_freq_1000[d_cur] - digit_freq_1000[d_prev], // Δ strength vs previous
                changed: d_cur !== d_prev,
            });
        }
        return segs;
    }, [digit_view, digit_freq_1000, strengthY]);
    // Auto-follow the newest tick, but only when the user is already parked near the right edge —
    // so scrolling back to inspect history isn't yanked forward on every incoming tick.
    const trail_scroll_ref = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        const el = trail_scroll_ref.current;
        if (!el) return;
        const near_right = el.scrollWidth - el.clientWidth - el.scrollLeft < 48;
        if (near_right) el.scrollLeft = el.scrollWidth;
    }, [digit_view]);
    const ready = digits.length >= WINDOW;

    return (
        <div className='agent'>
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

            <div className='agent__body'>
                {!ready && (
                    <div className='agent-loading'>
                        <Localize i18n_default_text='Connecting to live ticks…' />
                    </div>
                )}

                {ready && (
                    <div className='agent-digits'>
                        <div className='agent-digits__scroll' ref={trail_scroll_ref}>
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
                                {/* Label rides ABOVE the line at each point: "digit (% of last 1000)". */}
                                {digit_view.map((d, i) => (
                                    <span
                                        key={i}
                                        className={`agent-digits__label${i === digit_view.length - 1 ? ' agent-digits__label--last' : ''}`}
                                        style={{
                                            left: `${((i / trail_vb_w) * 100).toFixed(3)}%`,
                                            top: `${((strengthY(digit_freq_1000[d]) / DVB_H) * 100).toFixed(2)}%`,
                                            color: d % 2 === 0 ? '#22c55e' : '#f59e0b',
                                        }}
                                    >
                                        <b className='agent-digits__label-d'>{d}</b>
                                        <span className='agent-digits__label-pct'>
                                            ({digit_freq_1000[d].toFixed(1)}%)
                                        </span>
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
                                            {s.delta >= 0 ? '▲' : '▼'}
                                            {Math.abs(s.delta).toFixed(1)}
                                        </span>
                                    ) : null
                                )}
                            </div>
                        </div>
                        <span className='agent-digits__caption'>
                            <Localize i18n_default_text='DIGIT TRAIL · Y = % STRENGTH (LAST 1000) · Δ% BELOW · SCROLL ↔' />
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
});

export default Agent;
