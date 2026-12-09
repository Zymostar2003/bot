import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import Dialog from '@/components/shared_ui/dialog';
import { useStore } from '@/hooks/useStore';
import { Localize, localize } from '@deriv-com/translations';
import useSyntheticSymbols from '../analysis-tool/use-synthetic-symbols';
import {
    buildProposalParams,
    clamp,
    DURATION_LIMITS,
    getBarrierRange,
    isStakeValid,
    STAKE_LIMITS,
    TContractType,
    TDurationUnit,
    TRADE_TYPES,
    TTradeType,
} from './contract-config';
import { manual_trader_store as store } from './manual-trader-store';
import TradingLogin from './trading-login';
import useProposal from './use-proposal';
import './manual-trader.scss';

const DEFAULT_SYMBOL = '1HZ10V';

type TQuoteCard = {
    label: string;
    contract_type: TContractType;
    params: ReturnType<typeof buildProposalParams> | null;
    stake: number;
    currency: string;
    can_trade: boolean;
    disabled_reason: string;
};

const QuoteCard = observer(
    ({ label, contract_type, params, stake, currency, can_trade, disabled_reason }: TQuoteCard) => {
        const { quote, error } = useProposal(params);

        let reason = disabled_reason;
        if (!reason && error) reason = error;
        else if (!reason && !quote) reason = localize('Waiting for a quote…');
        const is_disabled = !can_trade || !!reason || !params || !quote;

        return (
            <div className={classNames('manual-trader__quote', `manual-trader__quote--${contract_type.toLowerCase()}`)}>
                <div className='manual-trader__quote-head'>
                    <span className='manual-trader__quote-label'>{label}</span>
                    {quote && !error && (
                        <span className='manual-trader__quote-spot'>
                            <Localize i18n_default_text='Spot' /> {quote.spot ?? '—'}
                        </span>
                    )}
                </div>
                <dl className='manual-trader__figures'>
                    <div>
                        <dt>
                            <Localize i18n_default_text='Payout' />
                        </dt>
                        <dd>{quote && !error ? `${quote.payout.toFixed(2)} ${currency}` : '—'}</dd>
                    </div>
                    <div>
                        <dt>
                            <Localize i18n_default_text='Potential loss' />
                        </dt>
                        <dd className='manual-trader__loss'>{`${stake.toFixed(2)} ${currency}`}</dd>
                    </div>
                </dl>
                <button
                    type='button'
                    className='manual-trader__buy'
                    disabled={is_disabled}
                    onClick={() => {
                        // Re-checked at click time; the server also rejects the buy if the price rose above ask_price.
                        if (!params || !quote || error) return;
                        store.buy(params, quote.ask_price);
                    }}
                >
                    {store.status === 'buying' ? localize('Buying…') : localize('Buy {{label}}', { label })}
                </button>
                {reason && <p className='manual-trader__hint'>{reason}</p>}
            </div>
        );
    }
);

const OpenTrade = observer(() => {
    const { contract, status, message, message_kind } = store;
    if (!contract && !message) return null;

    return (
        <section className='manual-trader__card' aria-live='polite'>
            {contract && (
                <>
                    <h3 className='manual-trader__card-title'>
                        {contract.is_sold ? localize('Last trade') : localize('Open trade')}
                    </h3>
                    <dl className='manual-trader__figures'>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Contract' />
                            </dt>
                            <dd>{contract.contract_type}</dd>
                        </div>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Stake' />
                            </dt>
                            <dd>{`${contract.buy_price.toFixed(2)} ${contract.currency}`}</dd>
                        </div>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Profit/Loss' />
                            </dt>
                            <dd
                                className={classNames({
                                    'manual-trader__profit': contract.profit > 0,
                                    'manual-trader__loss': contract.profit < 0,
                                })}
                            >
                                {`${contract.profit >= 0 ? '+' : ''}${contract.profit.toFixed(2)} ${contract.currency}`}
                            </dd>
                        </div>
                        <div>
                            <dt>
                                <Localize i18n_default_text='Status' />
                            </dt>
                            <dd>{contract.status}</dd>
                        </div>
                    </dl>
                    {status === 'open' && contract.is_valid_to_sell && (
                        <button type='button' className='manual-trader__sell' onClick={store.sell}>
                            <Localize i18n_default_text='Sell at {{price}}' values={{ price: contract.bid_price }} />
                        </button>
                    )}
                </>
            )}
            {message && <p className={`manual-trader__message manual-trader__message--${message_kind}`}>{message}</p>}
        </section>
    );
});

const ManualTrader = observer(() => {
    const { client } = useStore();
    const symbols = useSyntheticSymbols();
    const [trade_type, setTradeType] = React.useState<TTradeType>('rise_fall');
    const [symbol, setSymbol] = React.useState(DEFAULT_SYMBOL);
    const [stake_input, setStakeInput] = React.useState(String(STAKE_LIMITS.DEFAULT));
    const [duration, setDuration] = React.useState(5);
    const [duration_unit, setDurationUnit] = React.useState<TDurationUnit>('t');
    const [barrier, setBarrier] = React.useState(5);
    const [is_confirm_open, setConfirmOpen] = React.useState(false);

    const config = TRADE_TYPES[trade_type];
    const stake = Number(stake_input);
    const stake_ok = isStakeValid(stake);
    const limits = DURATION_LIMITS[duration_unit];
    const currency = store.account?.currency || (client.is_logged_in && client.currency) || 'USD';

    // Even/Odd buttons on the Analysis Tool hand over a symbol and trade type; never a purchase.
    React.useEffect(() => {
        const prefill = store.takePrefill();
        if (prefill) {
            setSymbol(prefill.symbol);
            setTradeType(prefill.trade_type);
        }
    }, [store.prefill]); // eslint-disable-line react-hooks/exhaustive-deps

    React.useEffect(() => {
        if (!config.units.includes(duration_unit)) setDurationUnit(config.units[0]);
    }, [config, duration_unit]);

    React.useEffect(() => {
        setDuration(value => clamp(value, limits.min, limits.max));
    }, [limits]);

    React.useEffect(() => {
        if (symbols.length && !symbols.some(item => item.symbol === symbol)) setSymbol(symbols[0].symbol);
    }, [symbols, symbol]);

    const buildParams = (contract_type: TContractType) => {
        if (!stake_ok || !config.units.includes(duration_unit)) return null;
        const range = getBarrierRange(contract_type);
        return buildProposalParams({
            stake,
            contract_type,
            currency,
            duration: clamp(duration, limits.min, limits.max),
            duration_unit,
            symbol,
            barrier: clamp(barrier, range.min, range.max),
        });
    };

    let disabled_reason = '';
    if (!store.has_token) disabled_reason = localize('Log in with Deriv to trade (see above).');
    else if (store.accounts_error) disabled_reason = store.accounts_error;
    else if (!store.account)
        disabled_reason = localize('No active {{type}} options account found.', { type: store.account_type });
    else if (store.status === 'buying') disabled_reason = localize('A trade is being placed…');
    else if (store.is_busy) disabled_reason = localize('Close your open trade first. One trade at a time.');
    else if (!stake_ok) disabled_reason = localize('Enter a valid stake.');

    const onAccountTypeChange = (type: 'demo' | 'real') => {
        if (type === 'real' && store.needs_real_confirmation) {
            setConfirmOpen(true);
            return;
        }
        store.setAccountType(type);
    };

    return (
        <div className='manual-trader'>
            <div className='manual-trader__body'>
                <TradingLogin />

                <section className='manual-trader__card'>
                    <div className='manual-trader__row'>
                        <div className='manual-trader__segmented' role='radiogroup' aria-label={localize('Account')}>
                            {(['demo', 'real'] as const).map(type => (
                                <button
                                    key={type}
                                    type='button'
                                    role='radio'
                                    aria-checked={store.account_type === type}
                                    className={classNames({ 'is-active': store.account_type === type })}
                                    disabled={store.is_busy}
                                    onClick={() => onAccountTypeChange(type)}
                                >
                                    {type === 'demo' ? localize('Demo') : localize('Real')}
                                </button>
                            ))}
                        </div>
                        {store.account_type === 'real' && (
                            <span className='manual-trader__real-badge'>
                                <Localize i18n_default_text='Real money' />
                            </span>
                        )}
                    </div>

                    <div className='manual-trader__segmented' role='tablist' aria-label={localize('Trade type')}>
                        {(Object.keys(TRADE_TYPES) as TTradeType[]).map(type => (
                            <button
                                key={type}
                                type='button'
                                role='tab'
                                aria-selected={trade_type === type}
                                className={classNames({ 'is-active': trade_type === type })}
                                onClick={() => setTradeType(type)}
                            >
                                {TRADE_TYPES[type].label}
                            </button>
                        ))}
                    </div>

                    <div className='manual-trader__fields'>
                        <label className='manual-trader__field'>
                            <span>
                                <Localize i18n_default_text='Market' />
                            </span>
                            <select value={symbol} onChange={e => setSymbol(e.target.value)} disabled={!symbols.length}>
                                {(symbols.length ? symbols : [{ symbol, display_name: symbol }]).map(item => (
                                    <option key={item.symbol} value={item.symbol}>
                                        {item.display_name}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className='manual-trader__field'>
                            <span>
                                <Localize i18n_default_text='Duration' />
                            </span>
                            <span className='manual-trader__inline'>
                                <input
                                    type='number'
                                    min={limits.min}
                                    max={limits.max}
                                    value={duration}
                                    onChange={e =>
                                        setDuration(clamp(Number(e.target.value) || limits.min, limits.min, limits.max))
                                    }
                                />
                                <select
                                    value={duration_unit}
                                    onChange={e => setDurationUnit(e.target.value as TDurationUnit)}
                                    disabled={config.units.length < 2}
                                >
                                    {config.units.map(unit => (
                                        <option key={unit} value={unit}>
                                            {DURATION_LIMITS[unit].label}
                                        </option>
                                    ))}
                                </select>
                            </span>
                        </label>

                        {config.has_barrier && (
                            <label className='manual-trader__field'>
                                <span>
                                    <Localize i18n_default_text='Last digit prediction' />
                                </span>
                                <select value={barrier} onChange={e => setBarrier(Number(e.target.value))}>
                                    {Array.from({ length: 10 }, (_, digit) => (
                                        <option key={digit} value={digit}>
                                            {digit}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}

                        <label className='manual-trader__field'>
                            <span>
                                <Localize
                                    i18n_default_text='Stake ({{currency}}), max {{max}}'
                                    values={{ currency, max: STAKE_LIMITS.MAX }}
                                />
                            </span>
                            <input
                                type='number'
                                min={STAKE_LIMITS.MIN}
                                max={STAKE_LIMITS.MAX}
                                step='0.01'
                                value={stake_input}
                                aria-invalid={!stake_ok}
                                onChange={e => setStakeInput(e.target.value)}
                            />
                            {!stake_ok && (
                                <span className='manual-trader__error'>
                                    <Localize
                                        i18n_default_text='Stake must be between {{min}} and {{max}}.'
                                        values={{ min: STAKE_LIMITS.MIN, max: STAKE_LIMITS.MAX }}
                                    />
                                </span>
                            )}
                        </label>
                    </div>
                </section>

                <div className='manual-trader__quotes'>
                    {config.contracts.map((contract_type, index) => {
                        const range = getBarrierRange(contract_type);
                        const barrier_invalid = config.has_barrier && (barrier < range.min || barrier > range.max);
                        return (
                            <QuoteCard
                                key={`${trade_type}-${contract_type}`}
                                label={config.contract_labels[index]}
                                contract_type={contract_type}
                                params={barrier_invalid ? null : buildParams(contract_type)}
                                stake={stake_ok ? stake : 0}
                                currency={currency}
                                can_trade={!store.needs_real_confirmation}
                                disabled_reason={
                                    barrier_invalid
                                        ? localize('{{label}} {{digit}} cannot win. Pick another digit.', {
                                              label: config.contract_labels[index],
                                              digit: barrier,
                                          })
                                        : disabled_reason
                                }
                            />
                        );
                    })}
                </div>

                <OpenTrade />
            </div>

            <Dialog
                title={localize('Switch to your real account?')}
                is_visible={is_confirm_open}
                confirm_button_text={localize('I understand, use real money')}
                cancel_button_text={localize('Stay on demo')}
                onConfirm={() => {
                    store.confirmReal();
                    store.setAccountType('real');
                    setConfirmOpen(false);
                }}
                onCancel={() => setConfirmOpen(false)}
                onClose={() => setConfirmOpen(false)}
                is_mobile_full_width={false}
                portal_element_id='modal_root'
                login={() => {}}
            >
                <Localize i18n_default_text='Real money. You can lose your whole stake.' />
            </Dialog>
        </div>
    );
});

export default ManualTrader;
