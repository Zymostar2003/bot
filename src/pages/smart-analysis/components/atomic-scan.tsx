import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { streamTickHistories } from '@/utils/deriv-websocket';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { TFullHistoryTick, TTick } from '@/utils/signal-engine/types';
import { filterSymbolsByCategory } from '@/utils/smart-analysis/category';
import { ATOM_RECENT, ATOM_WINDOW, atomSides, DIGIT_SIGNAL_MIN, scanAtoms } from '@/utils/smart-analysis/digit-atoms';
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

// Atomic scan: follows the last 1000 ticks of every volatility index live and ranks them by the side (of the
// selected contract) that is gaining fastest, with a signal when 3+ digits gain on one side. Tapping a market
// opens it above.
const AtomicScan = observer(() => {
    const { smart_analysis } = useStore();
    const { available_symbols, contract_type, active_barrier, symbol, setSymbol, full_history, pip_size } =
        smart_analysis;

    const [histories, setHistories] = React.useState<Map<string, TFullHistoryTick[]> | null>(null);
    const [is_live, setIsLive] = React.useState(false);
    const [has_stopped, setHasStopped] = React.useState(false);
    const [updated_at, setUpdatedAt] = React.useState<Date | null>(null);
    const latest = React.useRef(new Map<string, { ticks: TTick[]; pip?: number }>());
    const stop_stream = React.useRef<(() => void) | null>(null);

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
        return scanAtoms(current, sides, { contract_type, barrier: active_barrier });
    }, [histories, live_history, symbol, sides, contract_type, active_barrier]);
    const signals = rows.filter(row => row.signal).length;
    const has_signals = contract_type === 'even_odd' || contract_type === 'over_under';

    const stop = React.useCallback(() => {
        stop_stream.current?.();
        stop_stream.current = null;
        setIsLive(false);
    }, []);

    const start = () => {
        if (!markets.length) return;
        stop_stream.current?.();
        latest.current = new Map();
        setHistories(new Map());
        setHasStopped(false);
        setIsLive(true);
        stop_stream.current = streamTickHistories(
            markets.map(m => m.symbol),
            ATOM_WINDOW,
            {
                onUpdate: (market, ticks, pip) => latest.current.set(market, { ticks, pip }),
                onClose: () => {
                    stop_stream.current = null;
                    setIsLive(false);
                    setHasStopped(true);
                },
            }
        );
    };

    // Redraw from the latest ticks once a second while live.
    React.useEffect(() => {
        if (!is_live) return undefined;
        const pips = new Map(markets.map(m => [m.symbol, m.pip]));
        const timer = setInterval(() => {
            const next = new Map<string, TFullHistoryTick[]>();
            latest.current.forEach(({ ticks, pip }, market) => {
                // The open market uses the store's decimals, as the Atoms view below does, so the digits match.
                const decimals = market === symbol ? pip_size : (pip ?? decimalsOf(pips.get(market), ticks));
                next.set(market, toFullHistoryTicks(ticks, decimals));
            });
            setHistories(next);
            setUpdatedAt(new Date());
        }, REDRAW_MS);
        return () => clearInterval(timer);
    }, [is_live, markets, symbol, pip_size]);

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

            {is_live && loaded < markets.length && (
                <p className='atomic-scan__empty'>
                    {localize('Loading {{loaded}} / {{total}} markets…', { loaded, total: markets.length })}
                </p>
            )}
            {has_stopped && (
                <p className='atomic-scan__empty'>{localize('The live feed stopped. Tap Scan to start it again.')}</p>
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
                </p>
            )}

            {rows.length > 0 && (
                <>
                    <ol className='atomic-scan__list'>
                        {rows.map(({ symbol: market, top, giver, signal, gaining_digits }) => {
                            const gaining = top.state === 'gaining';
                            return (
                                <li key={market}>
                                    <button
                                        type='button'
                                        className={classNames('atomic-scan__row', {
                                            'atomic-scan__row--gaining': gaining,
                                            'atomic-scan__row--strong': top.flow_z >= STRONG_Z,
                                            'atomic-scan__row--current': market === symbol,
                                            'atomic-scan__row--signal': !!signal,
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
                    {updated_at && (
                        <small className='atomic-scan__time'>
                            {is_live
                                ? localize('Live, updated {{time}} · tap a market to open it', {
                                      time: updated_at.toLocaleTimeString(),
                                  })
                                : localize('Stopped at {{time}}', { time: updated_at.toLocaleTimeString() })}
                        </small>
                    )}
                </>
            )}
        </section>
    );
});

export default AtomicScan;
