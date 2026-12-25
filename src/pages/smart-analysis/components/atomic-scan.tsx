import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { streamTickHistories } from '@/utils/deriv-websocket';
import { botTickDuration } from '@/utils/rise-fall/bot-tick-duration';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { TFullHistoryTick, TTick } from '@/utils/signal-engine/types';
import { filterSymbolsByCategory } from '@/utils/smart-analysis/category';
import {
    ATOM_RECENT,
    ATOM_WINDOW,
    atomSides,
    DIGIT_SIGNAL_MIN,
    digitSignal,
    readAtoms,
    scanAtoms,
    signalWarnings,
    TSignalWarning,
} from '@/utils/smart-analysis/digit-atoms';
import { localize } from '@deriv-com/translations';

// A gainer this many standard errors above its earlier share is called strong.
const STRONG_Z = 2;
// Signals last a few seconds (a median of about 4 s on the live feed), so the scan runs live: every market's new
// ticks come in as they happen and the list is redrawn this often.
const REDRAW_MS = 1000;

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

// Decimal places of a market from its pip (0.01 → 2); without one, the most any of its prices shows (prices
// drop trailing zeros, but not all 1000 of them end in 0).
const decimalsOf = (pip: number | undefined, ticks: TTick[]) =>
    pip && pip < 1
        ? Math.round(-Math.log10(pip))
        : Math.max(0, ...ticks.map(t => (String(t.quote).split('.')[1] ?? '').length));

const DIGIT_SIDES = atomSides('digits', null);

// "7 or 8": the digits as a readable list.
const orList = (digits: number[]) =>
    digits.length > 1
        ? localize('{{first}} or {{last}}', {
              first: digits.slice(0, -1).join(', '),
              last: digits[digits.length - 1],
          })
        : String(digits[0]);

// The warnings' live score: each warning is checked on the market's very next tick. `chance` adds up each
// warning's own odds (its firing digits / 10), so fired and chance compare directly.
type TWarningTally = { checked: number; fired: number; chance: number };
const NO_TALLY: TWarningTally = { checked: 0, fired: 0, chance: 0 };

// Atomic scan: follows the last 1000 ticks of every volatility index live and ranks them by the side (of the
// selected contract) that is gaining fastest, with a signal when 3+ digits gain on one side. Tapping a market
// opens it above.
const AtomicScan = observer(() => {
    const { smart_analysis } = useStore();
    const { available_symbols, contract_type, active_barrier, symbol, setSymbol, full_history, pip_size } =
        smart_analysis;

    const [histories, setHistories] = React.useState<Map<string, TFullHistoryTick[]> | null>(null);
    const [is_live, setIsLive] = React.useState(false);
    // The feed lost its connection and is getting it back by itself (see streamTickHistories).
    const [is_reconnecting, setIsReconnecting] = React.useState(false);
    const [updated_at, setUpdatedAt] = React.useState<Date | null>(null);
    const [tally, setTally] = React.useState<TWarningTally>(NO_TALLY);
    const latest = React.useRef(new Map<string, TFullHistoryTick[]>());
    // When the last tick (or history) came in: "updated" shows this, so a feed that is down never looks live.
    const last_data_at = React.useRef(0);
    const stop_stream = React.useRef<(() => void) | null>(null);
    // Each market's warnings as of its last tick, to be checked on its next one.
    const pending = React.useRef(new Map<string, { epoch: number; warnings: TSignalWarning[] }>());
    const tally_ref = React.useRef<TWarningTally>(NO_TALLY);
    // What the stream callback needs from the latest render.
    const now = React.useRef({ contract_type, active_barrier, symbol, pip_size });
    now.current = { contract_type, active_barrier, symbol, pip_size };

    const markets = React.useMemo(() => filterSymbolsByCategory(available_symbols, 'volatility'), [available_symbols]);
    const names = React.useMemo(() => new Map(markets.map(m => [m.symbol, m.display_name])), [markets]);

    const sides = React.useMemo(
        () =>
            contract_type === 'matches_differs' && active_barrier === null
                ? atomSides('digits', null)
                : atomSides(contract_type, active_barrier),
        [contract_type, active_barrier]
    );
    // The open market is read from the same live ticks as the Atoms view below it, so its row always agrees
    // with the green digits there; the other markets are as of the last scan.
    const live_history = full_history.length >= ATOM_RECENT * 3 ? full_history : null;
    const rows = React.useMemo(() => {
        if (!histories) return [];
        const current = new Map(histories);
        if (live_history && current.has(symbol)) current.set(symbol, live_history);
        return scanAtoms(current, sides, {
            contract_type,
            barrier: active_barrier,
            rise_fall_ticks: contract_type === 'rise_fall' ? botTickDuration() : 1,
        });
    }, [histories, live_history, symbol, sides, contract_type, active_barrier]);
    const signals = rows.filter(row => row.signal).length;
    const watches = rows.filter(row => !row.signal && row.warnings.length).length;
    const has_signals = contract_type === 'even_odd' || contract_type === 'over_under';

    const stop = React.useCallback(() => {
        stop_stream.current?.();
        stop_stream.current = null;
        setIsLive(false);
        setIsReconnecting(false);
    }, []);

    const resetTally = () => {
        pending.current = new Map();
        tally_ref.current = NO_TALLY;
        setTally(NO_TALLY);
    };

    // A new tick (or the first history) of one market: score the warnings it had, then work out its new ones.
    const onMarketUpdate = (market: string, ticks: TTick[], pip?: number) => {
        const { contract_type: ct, active_barrier: barrier, symbol: open, pip_size: open_pip } = now.current;
        const pips = markets.find(m => m.symbol === market)?.pip;
        // The open market uses the store's decimals, as the Atoms view does, so the digits match.
        const decimals = market === open ? open_pip : (pip ?? decimalsOf(pips, ticks));
        const history = toFullHistoryTicks(ticks, decimals);
        latest.current.set(market, history);
        last_data_at.current = Date.now();
        if (history.length < ATOM_RECENT * 3) return;

        const before = pending.current.get(market);
        // Only when exactly one new tick followed the one the warnings were made on.
        if (before?.warnings.length && ticks.length > 1 && ticks[ticks.length - 2].epoch === before.epoch) {
            const fired = digitSignal(readAtoms(history, DIGIT_SIDES).atoms, ct, barrier)?.key;
            const t = tally_ref.current;
            tally_ref.current = {
                checked: t.checked + before.warnings.length,
                fired: t.fired + before.warnings.filter(w => w.key === fired).length,
                chance: t.chance + before.warnings.reduce((sum, w) => sum + w.digits.length / 10, 0),
            };
        }
        pending.current.set(market, {
            epoch: ticks[ticks.length - 1].epoch,
            warnings: signalWarnings(history, ct, barrier),
        });
    };

    const start = () => {
        if (!markets.length) return;
        stop_stream.current?.();
        latest.current = new Map();
        last_data_at.current = 0;
        resetTally();
        setHistories(new Map());
        setUpdatedAt(null);
        setIsReconnecting(false);
        setIsLive(true);
        stop_stream.current = streamTickHistories(
            markets.map(m => m.symbol),
            ATOM_WINDOW,
            {
                onUpdate: onMarketUpdate,
                onStatus: status => setIsReconnecting(status === 'reconnecting'),
            }
        );
    };

    // A new contract or barrier changes what is warned about: score afresh.
    React.useEffect(() => {
        resetTally();
    }, [contract_type, active_barrier]);

    // Redraw from the latest ticks once a second while live.
    React.useEffect(() => {
        if (!is_live) return undefined;
        const timer = setInterval(() => {
            setHistories(new Map(latest.current));
            setTally(tally_ref.current);
            if (last_data_at.current) setUpdatedAt(new Date(last_data_at.current));
        }, REDRAW_MS);
        return () => clearInterval(timer);
    }, [is_live]);

    // Leaving the Atoms view (or Smart Analysis) closes the feed.
    React.useEffect(() => () => stop_stream.current?.(), []);

    const loaded = histories?.size ?? 0;

    return (
        <section className='atomic-scan'>
            <div className='atomic-scan__head'>
                <h3>{localize('Atomic scan')}</h3>
                <button
                    type='button'
                    className={classNames('atomic-scan__run', { 'atomic-scan__run--stop': is_live })}
                    onClick={is_live ? stop : start}
                >
                    {is_live ? localize('Stop') : localize('Scan all volatilities')}
                </button>
            </div>

            {is_live && is_reconnecting && (
                <p className='atomic-scan__empty atomic-scan__empty--reconnecting' role='status'>
                    {localize('Connection lost: reconnecting to the live feed…')}
                </p>
            )}
            {is_live && !is_reconnecting && loaded < markets.length && (
                <p className='atomic-scan__empty'>
                    {localize('Loading {{loaded}} / {{total}} markets…', { loaded, total: markets.length })}
                </p>
            )}

            {rows.length > 0 && has_signals && (
                <p className={classNames('atomic-scan__summary', { 'atomic-scan__summary--on': signals > 0 })}>
                    {signals
                        ? localize('{{count}} signal(s): {{min}}+ digits gaining on one side', {
                              count: signals,
                              min: DIGIT_SIGNAL_MIN,
                          })
                        : localize('No signal: no market has {{min}}+ digits gaining on one side', {
                              min: DIGIT_SIGNAL_MIN,
                          })}
                    {watches > 0 && (
                        <span className='atomic-scan__summary-watch'>
                            {' · '}
                            {localize('{{count}} to watch', { count: watches })}
                        </span>
                    )}
                </p>
            )}

            {rows.length > 0 && (
                <>
                    <ol className='atomic-scan__list'>
                        {rows.map(({ symbol: market, top, giver, signal, gaining_digits, warnings }) => {
                            const gaining = top.state === 'gaining';
                            const watch = !signal ? warnings[0] : undefined;
                            return (
                                <li key={market}>
                                    <button
                                        type='button'
                                        className={classNames('atomic-scan__row', {
                                            'atomic-scan__row--gaining': gaining,
                                            'atomic-scan__row--strong': top.flow_z >= STRONG_Z,
                                            'atomic-scan__row--current': market === symbol,
                                            'atomic-scan__row--signal': !!signal,
                                            'atomic-scan__row--watch': !!watch,
                                        })}
                                        onClick={() => setSymbol(market)}
                                    >
                                        <span className='atomic-scan__market'>{names.get(market) ?? market}</span>
                                        <span className='atomic-scan__side'>
                                            {gaining ? `▲ ${top.label}` : localize('Stable')}
                                            {gaining && giver && (
                                                <small> {localize('from {{giver}}', { giver: giver.label })}</small>
                                            )}
                                        </span>
                                        {signal && (
                                            <span className='atomic-scan__signal'>
                                                {localize('SIGNAL: {{side}}', { side: signal.label })}
                                                {' · '}
                                                <small>
                                                    {localize('green digits {{digits}}', {
                                                        digits: gaining_digits.join(', '),
                                                    })}
                                                </small>
                                            </span>
                                        )}
                                        {has_signals && !signal && (
                                            <span className='atomic-scan__green'>
                                                {gaining_digits.length
                                                    ? localize('Green digits: {{digits}}', {
                                                          digits: gaining_digits.join(', '),
                                                      })
                                                    : localize('No green digits')}
                                            </span>
                                        )}
                                        {watch && (
                                            <span className='atomic-scan__watch'>
                                                {localize('WATCH: {{side}} · next tick {{digits}} fires it', {
                                                    side: watch.label,
                                                    digits: orList(watch.digits),
                                                })}
                                            </span>
                                        )}
                                        <span className='atomic-scan__numbers'>
                                            {pct(top.recent_share)} <small>/ {pct(top.fair)}</small>
                                            <small>
                                                {signed(top.charge)} e⁻ · z {top.flow_z.toFixed(1)}
                                            </small>
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ol>
                    {has_signals && tally.checked > 0 && (
                        <small className='atomic-scan__score'>
                            {localize(
                                'Warnings checked on the next tick: fired {{fired}} of {{checked}} ({{rate}}) · chance alone {{chance}}',
                                {
                                    fired: tally.fired,
                                    checked: tally.checked,
                                    rate: pct(tally.fired / tally.checked),
                                    chance: pct(tally.chance / tally.checked),
                                }
                            )}
                        </small>
                    )}
                    {updated_at && (
                        <small className='atomic-scan__time'>
                            {!is_live
                                ? localize('Stopped at {{time}}', { time: updated_at.toLocaleTimeString() })
                                : is_reconnecting
                                  ? localize('Reconnecting · last update {{time}}', {
                                        time: updated_at.toLocaleTimeString(),
                                    })
                                  : localize('Live, updated {{time}} · tap a market to open it', {
                                        time: updated_at.toLocaleTimeString(),
                                    })}
                        </small>
                    )}
                </>
            )}
        </section>
    );
});

export default AtomicScan;
