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
// for Even/Odd, Over/Under, Matches and Differs. The forecast is made for a RUN of the next N ticks
// (what an XML bot trades in 10-15 executions): it is locked for those N ticks — no flicker — and
// scored against them, then the latest data is analysed again for the next run.

const HISTORY = 3000;
const RUNS_KEPT = 20; // finished runs remembered per market
const ASSET_OPTIONS = SCAN_ASSETS.map(a => ({ text: a.l, value: a.v }));
const CANDLE_OPTIONS = [5, 10, 20].map(n => ({ text: `${n}-tick candles`, value: String(n) }));
const RUN_OPTIONS = [5, 10, 15, 20].map(n => ({ text: `${n}-trade runs`, value: String(n) }));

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

type TRun = { wins: number; total: number; fair: number };
type THistory = Record<TPick['market'], TRun[]>;
const emptyHistory = (): THistory => ({ even_odd: [], over_under: [], matches: [], differs: [] });
type TLocked = { forecast: TForecast; epoch: number };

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

type TPickCardProps = { pick: TPick; horizon: number; run: { wins: number; done: number }; history: TRun[] };

const PickCard = ({ pick, horizon, run, history }: TPickCardProps) => {
    const past_wins = history.reduce((s, r) => s + r.wins, 0);
    const past_total = history.reduce((s, r) => s + r.total, 0);
    const past_fair = past_total ? history.reduce((s, r) => s + r.fair * r.total, 0) / past_total : pick.fair;
    return (
        <div className={`digit-forecast-pick digit-forecast-pick--${pick.strength}`}>
            <div className='digit-forecast-pick__market'>{MARKET_TITLES[pick.market]}</div>
            <div className='digit-forecast-pick__label'>{pick.significant ? pick.label : 'NO EDGE'}</div>
            {!pick.significant && (
                <div className='digit-forecast-pick__lean'>Don&apos;t trade this now · leaning {pick.label}</div>
            )}
            <div className='digit-forecast-pick__meta'>
                Last 1000 ticks: {pct(pick.observed)} won · fair {pct(pick.fair, 0)} ·{' '}
                {pick.significant ? 'significant' : 'within chance'}
            </div>
            <div className='digit-forecast-pick__chance'>
                Win chance <strong>{pct(pick.probability)}</strong> per trade · fair {pct(pick.fair, 0)}
            </div>
            <div className='digit-forecast-pick__chance'>
                Expected <strong>{(pick.probability * horizon).toFixed(1)}</strong> wins of {horizon} (fair{' '}
                {(pick.fair * horizon).toFixed(1)})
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
                This run: <strong>{run.wins}</strong> won of {run.done}
            </div>
            <div className='digit-forecast-pick__meta'>
                {history.length ? (
                    <>
                        Past {history.length} runs: <strong>{pct(past_wins / past_total, 0)}</strong> won (fair{' '}
                        {pct(past_fair, 0)})
                    </>
                ) : (
                    'Past runs: none yet'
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
    const [horizon, setHorizon] = React.useState(15);
    const { ticks, pip } = useTicks(symbol);
    const cache_ref = React.useRef<TScoreCache>(new Map());
    const [locked, setLocked] = React.useState<TLocked | null>(null);
    const [history, setHistory] = React.useState<THistory>(emptyHistory);

    // Any setting change starts over: new analysis, no past runs.
    React.useEffect(() => {
        cache_ref.current = new Map();
        setLocked(null);
        setHistory(emptyHistory());
    }, [symbol, candle_size, horizon]);

    const series = React.useMemo(
        () => ({
            digits: ticks.map(t => lastDigitOf(t.quote, pip)),
            quotes: ticks.map(t => t.quote),
            epochs: ticks.map(t => t.epoch),
        }),
        [ticks, pip]
    );

    // Digits that came after the forecast was locked (the current run's trades).
    const run_digits = React.useMemo(() => {
        if (!locked) return [];
        const index = series.epochs.lastIndexOf(locked.epoch);
        return index < 0 ? [] : series.digits.slice(index + 1, index + 1 + horizon);
    }, [locked, series, horizon]);

    const analyse = React.useCallback(() => {
        const n = series.epochs.length;
        const forecast = buildForecast(
            series.digits,
            series.quotes,
            series.epochs,
            candle_size,
            cache_ref.current,
            horizon
        );
        setLocked(forecast ? { forecast, epoch: series.epochs[n - 1] } : null);
    }, [series, candle_size, horizon]);

    // Analyse once, keep the forecast locked for the whole run, then record the run and analyse
    // the latest data again. Between those moments nothing on screen changes.
    React.useEffect(() => {
        if (!locked) {
            analyse();
            return;
        }
        const lost = series.epochs.length > 0 && series.epochs.lastIndexOf(locked.epoch) < 0;
        if (run_digits.length >= horizon || lost) {
            if (!lost) {
                setHistory(prev => {
                    const next = { ...prev };
                    locked.forecast.picks.forEach(pick => {
                        next[pick.market] = [
                            ...prev[pick.market].slice(-(RUNS_KEPT - 1)),
                            {
                                wins: run_digits.filter(d => pickWins(pick, d)).length,
                                total: run_digits.length,
                                fair: pick.fair,
                            },
                        ];
                    });
                    return next;
                });
            }
            analyse();
        }
    }, [locked, run_digits, horizon, series, analyse]);

    const forecast = locked?.forecast ?? null;
    const last_tick = ticks[ticks.length - 1];
    const left = Math.max(0, horizon - run_digits.length);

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
                    list_items={RUN_OPTIONS}
                    value={String(horizon)}
                    should_show_empty_option={false}
                    placeholder='Run length'
                    onChange={e => setHorizon(Number(e.target.value))}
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
                    {!forecast.picks.some(p => p.significant) && (
                        <div className='digit-forecast-noedge'>
                            <strong>No real edge right now.</strong> On every market the recent digits are within what
                            pure chance produces, so no pick is shown. Trading now means paying the payout margin with
                            no advantage — use the Risk guard to cap any session.
                        </div>
                    )}
                    <div className='digit-forecast-lock'>
                        <div className='digit-forecast-lock__text'>
                            <strong>Forecast locked for the next {horizon} trades</strong>
                            <span>
                                {left} left · price {last_tick ? Number(last_tick.quote).toFixed(pip) : '—'} · from{' '}
                                {forecast.sample_size} ticks and 13 methods
                            </span>
                        </div>
                        <button type='button' className='digit-forecast-lock__button' onClick={analyse}>
                            Re-analyse now
                        </button>
                        <div className='digit-forecast-lock__track'>
                            <span style={{ width: `${((horizon - left) / horizon) * 100}%` }} />
                        </div>
                    </div>

                    <div className='digit-forecast__picks'>
                        {forecast.picks.map(pick => (
                            <PickCard
                                key={pick.market}
                                pick={pick}
                                horizon={horizon}
                                run={{
                                    wins: run_digits.filter(d => pickWins(pick, d)).length,
                                    done: run_digits.length,
                                }}
                                history={history[pick.market]}
                            />
                        ))}
                    </div>

                    <section className='digit-forecast-card'>
                        <h3 className='digit-forecast-card__title'>Digit chances for the next {horizon} trades</h3>
                        <div className='digit-circle-grid'>
                            {forecast.probabilities.map((p, d) => (
                                <DigitCircle
                                    key={d}
                                    digit={d}
                                    pct={p * 100}
                                    tone={toneOf(forecast.probabilities, d)}
                                    is_current={false}
                                />
                            ))}
                        </div>
                    </section>

                    {forecast.candle && <CandlePanel candle={forecast.candle} />}
                    <DeltaPanel deltas={forecast.last50_deltas} avg={forecast.delta_flow} />

                    <section className='digit-forecast-card'>
                        <h3 className='digit-forecast-card__title'>
                            Methods (weighted by how their forecasts held over past {horizon}-trade runs)
                        </h3>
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
