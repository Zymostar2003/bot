import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { fetchLongHistory } from '@/utils/deriv-websocket';
import {
    DEFAULT_TESTER_SETTINGS,
    describePattern,
    runPatternTest,
    TTesterResult,
    TTesterSettings,
} from '@/utils/smart-analysis/pattern-tester';
import { localize } from '@deriv-com/translations';

// Deriv keeps about a day of ticks: ~86,000 on 1-second markets, ~43,000 on 2-second ones.
const TICK_CHOICES = [20000, 40000, 80000];
const TOP_ROWS = 12;

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

// Decimal places of a market from its pip (0.01 → 2).
const decimalsOf = (pip?: number) => (pip && pip < 1 ? Math.round(-Math.log10(pip)) : undefined);

type TNumberFieldProps = {
    label: string;
    value: number;
    min: number;
    max: number;
    onChange: (value: number) => void;
};

const NumberField = ({ label, value, min, max, onChange }: TNumberFieldProps) => (
    <label className='pattern-tester__field'>
        <span>{label}</span>
        <input
            type='number'
            inputMode='numeric'
            min={min}
            max={max}
            value={value}
            onChange={e => {
                const next = Math.round(Number(e.target.value));
                if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
            }}
        />
    </label>
);

// Tests whether candle movement (trend on a long and a short scale, speed, candle size) predicts the next
// tick's last digit, on real history of the selected market. See utils/smart-analysis/pattern-tester.ts.
const PatternTesterPanel = observer(() => {
    const { smart_analysis } = useStore();
    const { symbol, available_symbols, _stream_pip_size } = smart_analysis;
    const market_name = available_symbols.find(s => s.symbol === symbol)?.display_name ?? symbol;

    const [tick_count, setTickCount] = React.useState(40000);
    const [settings, setSettings] = React.useState<TTesterSettings>(DEFAULT_TESTER_SETTINGS);
    const [progress, setProgress] = React.useState<number | null>(null);
    const [result, setResult] = React.useState<(TTesterResult & { symbol: string }) | null>(null);
    const [error, setError] = React.useState('');
    const run_id = React.useRef(0);

    const set = (key: keyof TTesterSettings) => (value: number) => setSettings(s => ({ ...s, [key]: value }));

    const run = async () => {
        if (!symbol) return;
        const id = ++run_id.current;
        setError('');
        setResult(null);
        setProgress(0);
        const { ticks, pip_size } = await fetchLongHistory(symbol, tick_count, {
            onProgress: received => id === run_id.current && setProgress(received),
        });
        if (id !== run_id.current) return;
        setProgress(null);
        const min_needed = settings.long_ticks * 20;
        if (ticks.length < min_needed) {
            setError(localize('Not enough history came in. Check the connection and try again.'));
            return;
        }
        const market_pip = available_symbols.find(s => s.symbol === symbol)?.pip;
        const pip = pip_size ?? decimalsOf(market_pip) ?? _stream_pip_size;
        // Let the progress text paint before the (short) number crunching.
        await new Promise(resolve => setTimeout(resolve, 0));
        setResult({ ...runPatternTest(ticks, pip, settings), symbol });
    };

    // A new market makes the old result misleading.
    React.useEffect(() => {
        run_id.current += 1;
        setResult(null);
        setProgress(null);
    }, [symbol]);

    const is_running = progress !== null;
    const rows = result?.patterns.slice(0, TOP_ROWS) ?? [];

    return (
        <div className='pattern-tester'>
            <div className='pattern-tester__intro'>
                <strong>{localize('Do candles predict the next digit?')}</strong>
                <p>
                    {localize(
                        'Each tick is labelled by its trend on a long and a short scale, its speed and its candle size. The oldest half of the history finds the best bet for each pattern; that bet is then checked, and checked again, on two later stretches it has never seen.'
                    )}
                </p>
            </div>

            <div className='pattern-tester__settings'>
                <label className='pattern-tester__field'>
                    <span>{localize('Ticks')}</span>
                    <select value={tick_count} onChange={e => setTickCount(Number(e.target.value))}>
                        {TICK_CHOICES.map(n => (
                            <option key={n} value={n}>
                                {n.toLocaleString()}
                            </option>
                        ))}
                    </select>
                </label>
                <NumberField
                    label={localize('Long scale (ticks)')}
                    value={settings.long_ticks}
                    min={10}
                    max={500}
                    onChange={set('long_ticks')}
                />
                <NumberField
                    label={localize('Short scale (ticks)')}
                    value={settings.short_ticks}
                    min={2}
                    max={50}
                    onChange={set('short_ticks')}
                />
                <NumberField
                    label={localize('Candle (ticks)')}
                    value={settings.candle_ticks}
                    min={2}
                    max={120}
                    onChange={set('candle_ticks')}
                />
                <NumberField
                    label={localize('Over/Under barrier')}
                    value={settings.barrier}
                    min={1}
                    max={8}
                    onChange={set('barrier')}
                />
            </div>

            <button type='button' className='pattern-tester__run' onClick={run} disabled={!symbol || is_running}>
                {is_running
                    ? localize('Loading {{received}} / {{total}} ticks…', {
                          received: (progress ?? 0).toLocaleString(),
                          total: tick_count.toLocaleString(),
                      })
                    : localize('Test {{market}}', { market: market_name })}
            </button>

            {error && <p className='pattern-tester__error'>{error}</p>}

            {result && (
                <>
                    <div
                        className={classNames('pattern-tester__verdict', {
                            'pattern-tester__verdict--edge': result.edges.length > 0,
                        })}
                    >
                        <strong>
                            {result.edges.length
                                ? localize('{{count}} pattern(s) beat chance twice on unseen ticks', {
                                      count: result.edges.length,
                                  })
                                : localize('No pattern beat chance on unseen ticks')}
                        </strong>
                        <p>
                            {result.edges.length
                                ? localize(
                                      'Promising, not proven: test again later (fresh ticks) and with other settings before trusting it with money.'
                                  )
                                : localize(
                                      'On this history, candle movement says nothing reliable about the next digit: patterns that looked good while learning fell back to chance on new ticks.'
                                  )}
                            {result.faded.length > 0 &&
                                ` ${localize(
                                    '{{count}} pattern(s) passed the first check but not the recheck: luck, not an edge.',
                                    { count: result.faded.length }
                                )}`}
                        </p>
                        <small>
                            {localize(
                                '{{ticks}} ticks: {{learn}} to learn, {{check}} to check, {{recheck}} to recheck. A pattern needs z ≥ {{z}} on the check (allowing for the {{count}} patterns tried), then beats chance again on the recheck.',
                                {
                                    ticks: result.ticks.toLocaleString(),
                                    learn: result.learn_ticks.toLocaleString(),
                                    check: result.check_ticks.toLocaleString(),
                                    recheck: result.recheck_ticks.toLocaleString(),
                                    z: result.z_needed.toFixed(2),
                                    count: result.patterns.filter(p => p.check.samples >= settings.min_samples).length,
                                }
                            )}
                        </small>
                    </div>

                    <div className='pattern-tester__digits' aria-label={localize('Digit spread')}>
                        {result.digit_share.map((share, digit) => (
                            <div key={digit} className='pattern-tester__digit'>
                                <span>{digit}</span>
                                <small>{pct(share)}</small>
                            </div>
                        ))}
                    </div>

                    <div className='pattern-tester__table' role='table'>
                        <div className='pattern-tester__row pattern-tester__row--head' role='row'>
                            <span role='columnheader'>{localize('Pattern')}</span>
                            <span role='columnheader'>{localize('Best bet')}</span>
                            <span role='columnheader'>{localize('Learn')}</span>
                            <span role='columnheader'>{localize('Check')}</span>
                            <span role='columnheader'>{localize('Recheck')}</span>
                            <span role='columnheader'>{localize('Chance')}</span>
                        </div>
                        {rows.map(row => (
                            <div
                                key={row.key}
                                role='row'
                                className={classNames('pattern-tester__row', {
                                    'pattern-tester__row--edge': row.status === 'edge',
                                    'pattern-tester__row--faded': row.status === 'faded',
                                    'pattern-tester__row--thin': row.check.samples < settings.min_samples,
                                })}
                            >
                                <span role='cell'>
                                    {describePattern(row.parts)}
                                    {row.status !== 'none' && (
                                        <em className='pattern-tester__badge'>
                                            {row.status === 'edge' ? localize('Edge') : localize('Faded')}
                                        </em>
                                    )}
                                    <small>
                                        {localize('{{share}} of ticks · {{n}} checked · z {{z}}', {
                                            share: pct(row.share),
                                            n: row.check.samples,
                                            z: row.check.z.toFixed(1),
                                        })}
                                    </small>
                                </span>
                                <span role='cell'>{row.bet.label}</span>
                                <span role='cell'>{pct(row.learn.rate)}</span>
                                <span
                                    role='cell'
                                    className={classNames({
                                        'pattern-tester__up': row.check.rate > row.bet.chance,
                                        'pattern-tester__down': row.check.rate < row.bet.chance,
                                    })}
                                >
                                    {pct(row.check.rate)}
                                </span>
                                <span
                                    role='cell'
                                    className={classNames({
                                        'pattern-tester__up': row.recheck.rate > row.bet.chance,
                                        'pattern-tester__down': row.recheck.rate < row.bet.chance,
                                    })}
                                >
                                    {pct(row.recheck.rate)}
                                </span>
                                <span role='cell'>{pct(row.bet.chance)}</span>
                            </div>
                        ))}
                    </div>
                    <p className='pattern-tester__note'>
                        {localize(
                            'Best {{rows}} of {{count}} patterns by their result on unseen ticks. "Learn" is how the bet did on the ticks it was picked from, so it always looks good; "Check" and "Recheck" are the honest numbers.',
                            { rows: rows.length, count: result.patterns.length }
                        )}
                    </p>
                </>
            )}
        </div>
    );
});

export default PatternTesterPanel;
