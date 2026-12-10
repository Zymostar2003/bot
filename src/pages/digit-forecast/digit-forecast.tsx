import React from 'react';
import DigitCircle, { TDigitCircleTone } from '@/components/shared/digit-circle';
import SelectNative from '@/components/shared_ui/select-native';
import { api_base } from '@/external/bot-skeleton';
import { DerivStream } from '@/utils/deriv-websocket';
import { buildForecast, pickWins, TForecast, TPick, TScoreCache } from '@/utils/digit-forecast/engine';
import { SCAN_ASSETS } from '@/utils/scanner/constants';
import { TTick } from '@/utils/signal-engine/types';
import './digit-forecast.scss';

// Digit Forecast: combines every digit "loop" the app knows (frequency, drift, Agent Δ flow, Markov
// chains, gap cycles, runs, digit EMA, tick direction, candle type and anatomy) into one forecast
// for Even/Odd, Over/Under, Matches and Differs, and keeps score of how its picks actually did.

const HISTORY = 3000;
const TRACK = 100; // picks remembered for the live hit rate
const ASSET_OPTIONS = SCAN_ASSETS.map(a => ({ text: a.l, value: a.v }));
const CANDLE_OPTIONS = [5, 10, 20].map(n => ({ text: `${n}-tick candles`, value: String(n) }));

const MARKET_TITLES: Record<TPick['market'], string> = {
    even_odd: 'Even / Odd',
    over_under: 'Over / Under',
    matches: 'Matches',
    differs: 'Differs',
};

const STRENGTH_TEXT: Record<TPick['strength'], string> = {
    none: 'No edge — wait',
    weak: 'Weak',
    moderate: 'Moderate',
    strong: 'Strong',
};

type TResult = { win: boolean; fair: number };
type TTracker = Record<TPick['market'], TResult[]>;
const emptyTracker = (): TTracker => ({ even_odd: [], over_under: [], matches: [], differs: [] });

const lastDigitOf = (price: number, pip: number) => parseInt(Number(price).toFixed(pip).slice(-1), 10);
const pct = (v: number, digits = 1) => `${(v * 100).toFixed(digits)}%`;

// Live ticks for `symbol` (3000 of history, then every new tick).
const useTicks = (symbol: string) => {
    const [state, setState] = React.useState<{ ticks: TTick[]; pip: number }>({ ticks: [], pip: 2 });
    React.useEffect(() => {
        setState({ ticks: [], pip: 2 });
        const fallback_pip = (api_base.pip_sizes as Record<string, number>)?.[symbol] ?? 2;
        const stream = new DerivStream({
            symbol,
            tag: 'DigitForecast',
            count: HISTORY,
            onTickHistory: (history, pips) => setState({ ticks: history.slice(-HISTORY), pip: pips || fallback_pip }),
            onTick: (tick, _all, pips) =>
                setState(prev => {
                    const last = prev.ticks[prev.ticks.length - 1];
                    if (last && last.epoch >= tick.epoch) return prev;
                    return { ticks: [...prev.ticks.slice(-(HISTORY - 1)), tick], pip: pips || prev.pip };
                }),
        });
        stream.start();
        return () => stream.destroy();
    }, [symbol]);
    return state;
};

const ForecastIcon = () => (
    <svg width='22' height='22' viewBox='0 0 24 24' aria-hidden='true'>
        <circle cx='12' cy='10' r='8' fill='#2563eb' />
        <path d='M12 5.5l1.2 2.8 2.8 1.2-2.8 1.2L12 13.5l-1.2-2.8L8 9.5l2.8-1.2z' fill='#fde047' />
        <path d='M6 20h12l-1.5-3h-9z' fill='#f59e0b' />
    </svg>
);

const PickCard = ({ pick, results }: { pick: TPick; results: TResult[] }) => {
    const wins = results.filter(r => r.win).length;
    const fair = results.length ? results.reduce((s, r) => s + r.fair, 0) / results.length : pick.fair;
    return (
        <div className={`digit-forecast-pick digit-forecast-pick--${pick.strength}`}>
            <div className='digit-forecast-pick__market'>{MARKET_TITLES[pick.market]}</div>
            <div className='digit-forecast-pick__label'>{pick.label}</div>
            <div className='digit-forecast-pick__chance'>
                Win chance <strong>{pct(pick.probability)}</strong> · fair {pct(pick.fair, 0)}
            </div>
            <div className='digit-forecast-pick__row'>
                <span className='digit-forecast-pick__badge'>{STRENGTH_TEXT[pick.strength]}</span>
                <span>
                    Edge {pick.edge >= 0 ? '+' : ''}
                    {pct(pick.edge)}
                </span>
            </div>
            <div className='digit-forecast-pick__meta'>{pick.agree} of 13 methods agree</div>
            <div className='digit-forecast-pick__meta'>
                {results.length ? (
                    <>
                        Live hits: <strong>{pct(wins / results.length, 0)}</strong> of last {results.length} (fair{' '}
                        {pct(fair, 0)})
                    </>
                ) : (
                    'Live hits: counting…'
                )}
            </div>
        </div>
    );
};

const toneOf = (p: number[], d: number): TDigitCircleTone => {
    const order = [...p.keys()].sort((a, b) => p[b] - p[a]);
    if (d === order[0]) return 'most';
    if (d === order[1]) return 'second_most';
    if (d === order[9]) return 'least';
    if (d === order[8]) return 'second_least';
    return 'none';
};

const CandlePanel = ({ candle }: { candle: NonNullable<TForecast['candle']> }) => {
    const { anatomy } = candle;
    return (
        <section className='digit-forecast-card'>
            <h3 className='digit-forecast-card__title'>Last candle</h3>
            <div className='digit-forecast-candle'>
                <div className='digit-forecast-candle__shape' aria-hidden='true'>
                    <span style={{ height: `${anatomy.upper_wick_pct}%` }} className='digit-forecast-candle__wick' />
                    <span
                        style={{ height: `${Math.max(anatomy.body_pct, 3)}%` }}
                        className={`digit-forecast-candle__body digit-forecast-candle__body--${anatomy.direction}`}
                    />
                    <span style={{ height: `${anatomy.lower_wick_pct}%` }} className='digit-forecast-candle__wick' />
                </div>
                <div className='digit-forecast-candle__facts'>
                    <div className='digit-forecast-candle__type'>{candle.type_label}</div>
                    <div>
                        Body {anatomy.body_pct.toFixed(0)}% · upper wick {anatomy.upper_wick_pct.toFixed(0)}% · lower
                        wick {anatomy.lower_wick_pct.toFixed(0)}%
                    </div>
                    <div className='digit-forecast-candle__after'>
                        After this candle type ({candle.samples} times): next candle even{' '}
                        <strong>{candle.next_even_pct.toFixed(1)}%</strong>, over 4{' '}
                        <strong>{candle.next_over4_pct.toFixed(1)}%</strong>, most common digit{' '}
                        <strong>{candle.next_top_digit}</strong>
                    </div>
                </div>
            </div>
        </section>
    );
};

const DeltaPanel = ({ deltas, avg }: { deltas: number[]; avg: number }) => {
    const max = Math.max(0.5, ...deltas.map(Math.abs));
    return (
        <section className='digit-forecast-card'>
            <h3 className='digit-forecast-card__title'>
                Agent Δ flow — last 50 differences{' '}
                <span className={avg >= 0 ? 'digit-forecast__up' : 'digit-forecast__down'}>
                    avg {avg >= 0 ? '+' : ''}
                    {avg.toFixed(2)}%
                </span>
            </h3>
            <div className='digit-forecast-delta'>
                {deltas.map((d, i) => (
                    <span
                        key={i}
                        className={`digit-forecast-delta__bar digit-forecast-delta__bar--${d >= 0 ? 'up' : 'down'}`}
                        style={{ height: `${(Math.abs(d) / max) * 50}%` }}
                    />
                ))}
            </div>
        </section>
    );
};

const DigitForecast = () => {
    const [symbol, setSymbol] = React.useState(SCAN_ASSETS[5].v);
    const [candle_size, setCandleSize] = React.useState(10);
    const { ticks, pip } = useTicks(symbol);
    const cache_ref = React.useRef<TScoreCache>(new Map());
    const pending_ref = React.useRef<{ epoch: number; picks: TPick[] } | null>(null);
    const [tracker, setTracker] = React.useState<TTracker>(emptyTracker);

    React.useEffect(() => {
        cache_ref.current = new Map();
        pending_ref.current = null;
        setTracker(emptyTracker());
    }, [symbol, candle_size]);

    const series = React.useMemo(
        () => ({
            digits: ticks.map(t => lastDigitOf(t.quote, pip)),
            quotes: ticks.map(t => t.quote),
            epochs: ticks.map(t => t.epoch),
        }),
        [ticks, pip]
    );

    const forecast = React.useMemo(
        () => buildForecast(series.digits, series.quotes, series.epochs, candle_size, cache_ref.current),
        [series, candle_size]
    );

    // Score the previous forecast against the tick that just came, then remember this one.
    React.useEffect(() => {
        const n = series.epochs.length;
        if (!forecast || !n) return;
        const latest_epoch = series.epochs[n - 1];
        const pending = pending_ref.current;
        if (pending && pending.epoch < latest_epoch && n > 1 && series.epochs[n - 2] === pending.epoch) {
            const digit = series.digits[n - 1];
            setTracker(prev => {
                const next = { ...prev };
                pending.picks.forEach(pick => {
                    next[pick.market] = [
                        ...prev[pick.market].slice(-(TRACK - 1)),
                        { win: pickWins(pick, digit), fair: pick.fair },
                    ];
                });
                return next;
            });
        }
        pending_ref.current = { epoch: latest_epoch, picks: forecast.picks };
    }, [forecast, series]);

    const last_tick = ticks[ticks.length - 1];

    return (
        <div className='digit-forecast'>
            <div className='digit-forecast__header'>
                <span className='digit-forecast__heading'>
                    <ForecastIcon /> Digit Forecast
                </span>
                <SelectNative
                    className='digit-forecast__select'
                    list_items={ASSET_OPTIONS}
                    value={symbol}
                    should_show_empty_option={false}
                    placeholder='Asset'
                    onChange={e => setSymbol(e.target.value)}
                />
                <SelectNative
                    className='digit-forecast__select digit-forecast__select--small'
                    list_items={CANDLE_OPTIONS}
                    value={String(candle_size)}
                    should_show_empty_option={false}
                    placeholder='Candles'
                    onChange={e => setCandleSize(Number(e.target.value))}
                />
            </div>

            {!forecast ? (
                <div className='digit-forecast__loading'>Loading ticks…</div>
            ) : (
                <div className='digit-forecast__body'>
                    {last_tick && (
                        <div className='digit-forecast__price'>
                            {Number(last_tick.quote).toFixed(pip)}
                            <span> · next-tick forecast from {forecast.sample_size} ticks and 13 methods</span>
                        </div>
                    )}

                    <div className='digit-forecast__picks'>
                        {forecast.picks.map(pick => (
                            <PickCard key={pick.market} pick={pick} results={tracker[pick.market]} />
                        ))}
                    </div>

                    <section className='digit-forecast-card'>
                        <h3 className='digit-forecast-card__title'>Next digit — combined probability</h3>
                        <div className='digit-circle-grid'>
                            {forecast.probabilities.map((p, d) => (
                                <DigitCircle
                                    key={d}
                                    digit={d}
                                    pct={p * 100}
                                    tone={toneOf(forecast.probabilities, d)}
                                    is_current={d === series.digits[series.digits.length - 1]}
                                />
                            ))}
                        </div>
                    </section>

                    {forecast.candle && <CandlePanel candle={forecast.candle} />}
                    <DeltaPanel deltas={forecast.last50_deltas} avg={forecast.delta_flow} />

                    <section className='digit-forecast-card'>
                        <h3 className='digit-forecast-card__title'>Methods (weighted by their last 150 ticks)</h3>
                        <table className='digit-forecast-methods'>
                            <thead>
                                <tr>
                                    <th>Method</th>
                                    <th>Weight</th>
                                    <th>Top digit</th>
                                    <th>Hit ≥10%</th>
                                </tr>
                            </thead>
                            <tbody>
                                {[...forecast.models]
                                    .sort((a, b) => b.weight - a.weight)
                                    .map(m => (
                                        <tr key={m.id}>
                                            <td>
                                                <div className='digit-forecast-methods__name'>{m.name}</div>
                                                <div className='digit-forecast-methods__desc'>{m.describe}</div>
                                            </td>
                                            <td>{pct(m.weight)}</td>
                                            <td>{m.id === 'baseline' ? '—' : m.top_digit}</td>
                                            <td>{pct(m.hit_rate, 0)}</td>
                                        </tr>
                                    ))}
                            </tbody>
                        </table>
                    </section>
                </div>
            )}
        </div>
    );
};

export default DigitForecast;
