import React from 'react';
import classNames from 'classnames';
import { Localize, localize } from '@deriv-com/translations';
import { CALC_CURRENCIES, convert, fetchKesPerUsdt, formatMoney, TCalcCurrency } from './currency';
import {
    calculateMartingale,
    MARTINGALE_DEFAULTS,
    MAX_LOSSES_IN_ROW,
    RISK_PRESETS,
    stakePercentForMaxLoss,
    TMartingaleInputs,
    TMartingaleResult,
    validateInputs,
} from './martingale-utils';
import './martingale-calculator.scss';

type TMartingaleCalculator = {
    defaultCurrency: TCalcCurrency;
    // Logged-in account balance in USDT, offered as the starting capital.
    balanceUsdt?: number;
    // Shown only when the values can be applied to the bot. Always receives USDT amounts.
    onUseValues?: (result_usdt: TMartingaleResult, inputs: TMartingaleInputs) => void;
};

// Deriv's smallest stake for these contracts (also Manual Trader's minimum).
const MIN_STAKE_USDT = 0.35;

type TRateStatus = 'loading' | 'live' | 'manual' | 'failed';

type TField = {
    name: keyof TMartingaleInputs;
    label: string;
    min: number;
    max?: number;
    step: number;
    suffix?: string;
};

const MartingaleCalculator = ({ defaultCurrency, balanceUsdt, onUseValues }: TMartingaleCalculator) => {
    // Auto: the user picks how much of the capital a full losing streak may cost; the stake % follows.
    const [mode, setMode] = React.useState<'auto' | 'manual'>('auto');
    const [max_loss_input, setMaxLossInput] = React.useState(String(RISK_PRESETS[1].max_loss_percent));
    const [currency, setCurrency] = React.useState<TCalcCurrency>(defaultCurrency);
    const [rate_input, setRateInput] = React.useState('');
    const [rate_status, setRateStatus] = React.useState<TRateStatus>('loading');
    const [rate_updated, setRateUpdated] = React.useState('');

    React.useEffect(() => {
        let is_active = true;
        fetchKesPerUsdt()
            .then(({ kes_per_usdt, updated_at }) => {
                if (!is_active) return;
                // Don't overwrite a rate the user already typed.
                setRateInput(prev => prev || kes_per_usdt.toFixed(2));
                setRateStatus(prev => (prev === 'manual' ? prev : 'live'));
                setRateUpdated(updated_at);
            })
            .catch(() => is_active && setRateStatus(prev => (prev === 'manual' ? prev : 'failed')));
        return () => {
            is_active = false;
        };
    }, []);

    const rate = Number(rate_input);
    const has_rate = rate > 0;
    const other: TCalcCurrency = currency === 'USDT' ? 'KES' : 'USDT';

    const [values, setValues] = React.useState<Record<keyof TMartingaleInputs, string>>({
        // 1000 KES is under 8 USDT, too little for Deriv's minimum stake once split across a losing streak.
        capital: String(defaultCurrency === 'KES' ? 10000 : MARTINGALE_DEFAULTS.capital),
        stake_percent: String(MARTINGALE_DEFAULTS.stake_percent),
        take_profit_multiple: String(MARTINGALE_DEFAULTS.take_profit_multiple),
        losses_in_row: String(MARTINGALE_DEFAULTS.losses_in_row),
        multiplier: String(MARTINGALE_DEFAULTS.multiplier),
    });
    const [applied, setApplied] = React.useState(false);

    const max_loss_percent = Number(max_loss_input);
    const max_loss_error =
        mode === 'auto' && !(max_loss_percent > 0 && max_loss_percent <= 100)
            ? localize('Enter a percentage between 0 and 100.')
            : '';
    const auto_stake_percent = stakePercentForMaxLoss(
        max_loss_percent,
        Number(values.losses_in_row),
        Number(values.multiplier)
    );
    // In auto mode the stake % is derived from the risk limit rather than typed.
    const shown_values = mode === 'auto' ? { ...values, stake_percent: String(auto_stake_percent) } : values;

    const inputs: TMartingaleInputs = {
        capital: Number(values.capital),
        stake_percent: Number(shown_values.stake_percent),
        take_profit_multiple: Number(values.take_profit_multiple),
        losses_in_row: Number(values.losses_in_row),
        multiplier: Number(values.multiplier),
    };
    const errors = validateInputs(inputs);
    if (mode === 'auto' && inputs.stake_percent > 0 && inputs.stake_percent < 0.01)
        errors.stake_percent = localize(
            'The risk limit is too small for this many losses. Raise it or lower the losses.'
        );
    const is_valid = Object.keys(errors).length === 0;
    const result = is_valid && !max_loss_error ? calculateMartingale(inputs) : null;
    const money = (value: number) => formatMoney(value, currency);
    const otherMoney = (value: number) => (has_rate ? formatMoney(convert(value, currency, other, rate), other) : '');
    const both = (value: number) => (has_rate ? `${money(value)} (≈ ${otherMoney(value)})` : money(value));
    const amount = (value: number) => (
        <>
            {money(value)}
            {has_rate && <span className='martingale-calculator__alt'>≈ {otherMoney(value)}</span>}
        </>
    );

    // Keeps the same scenario when switching currency: the capital is converted at the current rate.
    const switchCurrency = (next: TCalcCurrency) => {
        if (next === currency) return;
        setApplied(false);
        if (has_rate && Number(values.capital) > 0) {
            const converted = convert(Number(values.capital), currency, next, rate);
            setValues(prev => ({ ...prev, capital: String(Math.round(converted * 100) / 100) }));
        }
        setCurrency(next);
    };

    const balance_in_currency =
        balanceUsdt && balanceUsdt > 0 && (currency === 'USDT' || has_rate)
            ? Math.floor(convert(balanceUsdt, 'USDT', currency, rate) * 100) / 100
            : null;

    const stake_usdt =
        result && (currency === 'USDT' || has_rate) ? convert(result.stake, currency, 'USDT', rate) : null;

    const can_apply = !!onUseValues && stake_usdt !== null && stake_usdt >= MIN_STAKE_USDT;

    const fields: TField[] = [
        { name: 'capital', label: localize('Initial capital ({{currency}})', { currency }), min: 1, step: 1 },
        { name: 'stake_percent', label: localize('Stake (% of capital)'), min: 0.01, max: 100, step: 0.5, suffix: '%' },
        { name: 'take_profit_multiple', label: localize('Take profit (× stake)'), min: 0.1, step: 0.5, suffix: '×' },
        {
            name: 'losses_in_row',
            label: localize('Losses in a row to survive (max {{max}})', { max: MAX_LOSSES_IN_ROW }),
            min: 1,
            max: MAX_LOSSES_IN_ROW,
            step: 1,
        },
        { name: 'multiplier', label: localize('Multiplier after a loss'), min: 1, step: 0.1, suffix: '×' },
    ];

    let severity = 'low';
    if (result && result.stop_loss_percent >= 50) severity = 'high';
    else if (result && result.stop_loss_percent >= 20) severity = 'medium';

    return (
        <section className='martingale-calculator' aria-label={localize('Martingale risk calculator')}>
            <div className='martingale-calculator__card'>
                <h3 className='martingale-calculator__title'>
                    <Localize i18n_default_text='Martingale risk calculator' />
                </h3>
                <div className='martingale-calculator__currency-row'>
                    <div
                        className='martingale-calculator__segmented'
                        role='radiogroup'
                        aria-label={localize('Enter amounts in')}
                    >
                        {CALC_CURRENCIES.map(item => (
                            <button
                                key={item}
                                type='button'
                                role='radio'
                                aria-checked={currency === item}
                                className={classNames({ 'is-active': currency === item })}
                                onClick={() => switchCurrency(item)}
                            >
                                {item}
                            </button>
                        ))}
                    </div>
                    <label className='martingale-calculator__rate'>
                        <span>1 USDT =</span>
                        <input
                            type='number'
                            inputMode='decimal'
                            min={0}
                            step={0.01}
                            value={rate_input}
                            placeholder={rate_status === 'loading' ? localize('Loading…') : ''}
                            aria-label={localize('KES per USDT')}
                            aria-invalid={rate_status !== 'loading' && !has_rate}
                            onChange={e => {
                                setRateInput(e.target.value);
                                setRateStatus('manual');
                            }}
                        />
                        <span>KES</span>
                    </label>
                    <span className='martingale-calculator__hint'>
                        {rate_status === 'loading' && localize('Fetching today’s rate…')}
                        {rate_status === 'live' &&
                            localize('Live rate (USDT treated as 1 USD), updated {{time}}. You can edit it.', {
                                time: rate_updated,
                            })}
                        {rate_status === 'manual' && localize('Using your rate.')}
                        {rate_status === 'failed' && localize('Couldn’t fetch the live rate. Enter today’s KES rate.')}
                    </span>
                </div>
                <div className='martingale-calculator__currency-row'>
                    <div className='martingale-calculator__segmented' role='radiogroup' aria-label={localize('Mode')}>
                        {(['auto', 'manual'] as const).map(item => (
                            <button
                                key={item}
                                type='button'
                                role='radio'
                                aria-checked={mode === item}
                                className={classNames({ 'is-active': mode === item })}
                                onClick={() => {
                                    setApplied(false);
                                    // Manual starts from the stake auto mode worked out.
                                    if (item === 'manual' && mode === 'auto' && auto_stake_percent > 0)
                                        setValues(prev => ({ ...prev, stake_percent: String(auto_stake_percent) }));
                                    setMode(item);
                                }}
                            >
                                {item === 'auto' ? localize('Auto risk') : localize('Manual')}
                            </button>
                        ))}
                    </div>
                    {balance_in_currency !== null && (
                        <button
                            type='button'
                            className='martingale-calculator__link'
                            onClick={() => {
                                setApplied(false);
                                setValues(prev => ({ ...prev, capital: String(balance_in_currency) }));
                            }}
                        >
                            <Localize
                                i18n_default_text='Use my balance ({{amount}})'
                                values={{ amount: money(balance_in_currency) }}
                            />
                        </button>
                    )}
                </div>
                {mode === 'auto' && (
                    <div className='martingale-calculator__auto'>
                        <span className='martingale-calculator__hint'>
                            <Localize i18n_default_text='Most of your capital you accept losing in one losing streak:' />
                        </span>
                        <div
                            className='martingale-calculator__segmented'
                            role='radiogroup'
                            aria-label={localize('Risk level')}
                        >
                            {RISK_PRESETS.map(preset => (
                                <button
                                    key={preset.id}
                                    type='button'
                                    role='radio'
                                    aria-checked={max_loss_percent === preset.max_loss_percent}
                                    className={classNames({
                                        'is-active': max_loss_percent === preset.max_loss_percent,
                                    })}
                                    onClick={() => {
                                        setApplied(false);
                                        setMaxLossInput(String(preset.max_loss_percent));
                                    }}
                                >
                                    {localize(preset.label)} {preset.max_loss_percent}%
                                </button>
                            ))}
                        </div>
                        <span className='martingale-calculator__input martingale-calculator__input--small'>
                            <input
                                type='number'
                                inputMode='decimal'
                                min={1}
                                max={100}
                                step={1}
                                value={max_loss_input}
                                aria-label={localize('Maximum loss (% of capital)')}
                                aria-invalid={!!max_loss_error}
                                onChange={e => {
                                    setApplied(false);
                                    setMaxLossInput(e.target.value);
                                }}
                            />
                            <span className='martingale-calculator__suffix'>%</span>
                        </span>
                        {max_loss_error && <span className='martingale-calculator__error'>{max_loss_error}</span>}
                    </div>
                )}
                <div className='martingale-calculator__fields'>
                    {fields.map(({ name, label, min, max, step, suffix }) => (
                        <label key={name} className='martingale-calculator__field'>
                            <span>{label}</span>
                            <span className='martingale-calculator__input'>
                                <input
                                    type='number'
                                    inputMode='decimal'
                                    min={min}
                                    max={max}
                                    step={step}
                                    value={shown_values[name]}
                                    aria-invalid={!!errors[name]}
                                    readOnly={mode === 'auto' && name === 'stake_percent'}
                                    onChange={e => {
                                        setApplied(false);
                                        setValues(prev => ({ ...prev, [name]: e.target.value }));
                                    }}
                                />
                                {suffix && <span className='martingale-calculator__suffix'>{suffix}</span>}
                            </span>
                            {mode === 'auto' && name === 'stake_percent' && !errors[name] && (
                                <span className='martingale-calculator__hint'>
                                    <Localize i18n_default_text='Set automatically from your risk limit.' />
                                </span>
                            )}
                            {errors[name] && <span className='martingale-calculator__error'>{errors[name]}</span>}
                        </label>
                    ))}
                </div>
            </div>

            {result && (
                <>
                    <dl className='martingale-calculator__summary'>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Stake' />
                            </dt>
                            <dd>{amount(result.stake)}</dd>
                        </div>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Take profit' />
                            </dt>
                            <dd className='martingale-calculator__profit'>{amount(result.take_profit)}</dd>
                        </div>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Stop loss' />
                            </dt>
                            <dd className='martingale-calculator__loss'>{amount(result.stop_loss)}</dd>
                        </div>
                    </dl>

                    {stake_usdt !== null && stake_usdt < MIN_STAKE_USDT && (
                        <p className='martingale-calculator__warning martingale-calculator__warning--high' role='alert'>
                            <Localize
                                i18n_default_text='First stake ≈ {{stake}} USDT is below the {{min}} USD minimum. Raise capital or risk, or lower losses in a row.'
                                values={{ stake: stake_usdt.toFixed(2), min: MIN_STAKE_USDT }}
                            />
                        </p>
                    )}
                    <p
                        className={classNames(
                            'martingale-calculator__warning',
                            `martingale-calculator__warning--${severity}`
                        )}
                        role='note'
                    >
                        <Localize
                            i18n_default_text='{{count}} losses in a row cost {{amount}} ({{percent}}% of capital).'
                            values={{
                                count: inputs.losses_in_row,
                                amount: both(result.stop_loss),
                                percent: result.stop_loss_percent.toFixed(1),
                            }}
                        />
                    </p>

                    <div className='martingale-calculator__card'>
                        <table className='martingale-calculator__table'>
                            <thead>
                                <tr>
                                    <th scope='col'>
                                        <Localize i18n_default_text='Step' />
                                    </th>
                                    <th scope='col'>
                                        <Localize i18n_default_text='Stake' />
                                    </th>
                                    <th scope='col'>
                                        <Localize i18n_default_text='Total lost if this loses' />
                                    </th>
                                    <th scope='col'>
                                        <Localize i18n_default_text='% of capital' />
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {result.steps.map(({ step, stake, total_lost }) => (
                                    <tr key={step}>
                                        <td>{step}</td>
                                        <td>{amount(stake)}</td>
                                        <td>{amount(total_lost)}</td>
                                        <td>{((total_lost / inputs.capital) * 100).toFixed(1)}%</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {onUseValues && (
                        <div className='martingale-calculator__apply'>
                            <button
                                type='button'
                                className='martingale-calculator__button'
                                disabled={!can_apply}
                                onClick={() => {
                                    if (!can_apply) return;
                                    // The bot trades in the account's dollar currency: recompute from the USDT capital.
                                    const capital_usdt = convert(inputs.capital, currency, 'USDT', rate);
                                    onUseValues(calculateMartingale({ ...inputs, capital: capital_usdt }), inputs);
                                    setApplied(true);
                                }}
                            >
                                <Localize i18n_default_text='Use these values' />
                            </button>
                            <span className='martingale-calculator__hint'>
                                {applied
                                    ? localize('Sent to Bot Builder. Review the bot there before running it.')
                                    : localize('Builds a Martingale bot with these values in Bot Builder.')}
                            </span>
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

export default MartingaleCalculator;
