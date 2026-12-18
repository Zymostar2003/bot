import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { fetchHistoryBatch } from '@/utils/deriv-websocket';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { TFullHistoryTick } from '@/utils/signal-engine/types';
import { filterSymbolsByCategory } from '@/utils/smart-analysis/category';
import { ATOM_WINDOW, atomSides, DIGIT_SIGNAL_MIN, scanAtoms } from '@/utils/smart-analysis/digit-atoms';
import { localize } from '@deriv-com/translations';

// A gainer this many standard errors above its earlier share is called strong.
const STRONG_Z = 2;

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

// Decimal places of a market from its pip (0.01 → 2).
const decimalsOf = (pip?: number) => (pip && pip < 1 ? Math.round(-Math.log10(pip)) : 2);

// Atomic scan: fetches the last 1000 ticks of every volatility index and ranks them by the side (of the
// selected contract) that is gaining fastest. Tapping a market opens it above.
const AtomicScan = observer(() => {
    const { smart_analysis } = useStore();
    const { available_symbols, contract_type, active_barrier, symbol, setSymbol } = smart_analysis;

    const [histories, setHistories] = React.useState<Map<string, TFullHistoryTick[]> | null>(null);
    const [progress, setProgress] = React.useState<[number, number] | null>(null);
    const [scanned_at, setScannedAt] = React.useState<Date | null>(null);

    const markets = React.useMemo(() => filterSymbolsByCategory(available_symbols, 'volatility'), [available_symbols]);
    const names = React.useMemo(() => new Map(markets.map(m => [m.symbol, m.display_name])), [markets]);

    const sides = React.useMemo(
        () =>
            contract_type === 'matches_differs' && active_barrier === null
                ? atomSides('digits', null)
                : atomSides(contract_type, active_barrier),
        [contract_type, active_barrier]
    );
    const rows = React.useMemo(
        () => (histories ? scanAtoms(histories, sides, { contract_type, barrier: active_barrier }) : []),
        [histories, sides, contract_type, active_barrier]
    );
    const signals = rows.filter(row => row.signal).length;
    const has_signals = contract_type === 'even_odd' || contract_type === 'over_under';

    const scan = async () => {
        if (!markets.length || progress) return;
        setProgress([0, markets.length]);
        const batch = await fetchHistoryBatch(
            markets.map(m => m.symbol),
            ATOM_WINDOW,
            { timeoutMs: 20000, onProgress: (received, total) => setProgress([received, total]) }
        );
        const next = new Map<string, TFullHistoryTick[]>();
        markets.forEach(m => {
            const ticks = batch.get(m.symbol);
            if (ticks?.length) next.set(m.symbol, toFullHistoryTicks(ticks, decimalsOf(m.pip)));
        });
        setHistories(next);
        setScannedAt(new Date());
        setProgress(null);
    };

    return (
        <section className='atomic-scan'>
            <div className='atomic-scan__head'>
                <h3>{localize('Atomic scan')}</h3>
                <button type='button' className='atomic-scan__run' onClick={scan} disabled={!!progress}>
                    {progress
                        ? localize('Scanning {{received}} / {{total}}…', {
                              received: progress[0],
                              total: progress[1],
                          })
                        : histories
                          ? localize('Scan again')
                          : localize('Scan all volatilities')}
                </button>
            </div>

            {histories && !rows.length && <p className='atomic-scan__empty'>{localize('No market answered.')}</p>}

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
                        {rows.map(({ symbol: market, top, giver, signal }) => {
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
                                            {giver && (
                                                <small> {localize('from {{giver}}', { giver: giver.label })}</small>
                                            )}
                                        </span>
                                        {signal && (
                                            <span className='atomic-scan__signal'>
                                                {localize('SIGNAL: {{side}}', { side: signal.label })}
                                                <small>
                                                    {localize('digits {{digits}} gaining', {
                                                        digits: signal.digits.join(', '),
                                                    })}
                                                </small>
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
                    {scanned_at && (
                        <small className='atomic-scan__time'>
                            {localize('Scanned at {{time}} · tap a market to open it', {
                                time: scanned_at.toLocaleTimeString(),
                            })}
                        </small>
                    )}
                </>
            )}
        </section>
    );
});

export default AtomicScan;
