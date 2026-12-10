import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import AppTabs from '@/components/shared/app-tabs';
import Dialog from '@/components/shared_ui/dialog';
import { useStore } from '@/hooks/useStore';
import { Localize, localize } from '@deriv-com/translations';
import {
    buildProposalParams,
    clamp,
    DURATION_LIMITS,
    getBarrierRange,
    isStakeValid,
    STAKE_LIMITS,
    TContractType,
    TDurationUnit,
    TRADE_TYPE_ORDER,
    TRADE_TYPES,
    TTradeType,
} from './contract-config';
import { manual_trader_store as store } from './manual-trader-store';
import { getExpiryKind, getTradeTypeRules, useActiveSymbols, useContractsFor } from './market-data';
import MarketPicker from './market-picker';
import Positions from './positions';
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
    display_name: string;
};

const QuoteCard = observer(
    ({ label, contract_type, params, stake, currency, can_trade, disabled_reason, display_name }: TQuoteCard) => {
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
                        store.buy(params, quote.ask_price, display_name);
                    }}
                >
                    {store.status === 'buying' ? localize('Buying…') : localize('Buy {{label}}', { label })}
                </button>
                {reason && <p className='manual-trader__hint'>{reason}</p>}
            </div>
        );
    }
);

// Latest buy/settle/error message, like DTrader's purchase toasts.
const TradeMessage = observer(() =>
    store.message ? (
        <p
            className={`manual-trader__message manual-trader__message--${store.message_kind}`}
            role='status'
            aria-live='polite'
        >
            {store.message}
        </p>
    ) : null
);

const ManualTrader = observer(() => {
    const { client } = useStore();
    const symbols = useActiveSymbols();
    const [trade_type, setTradeType] = React.useState<TTradeType>('rise_fall');
    const [symbol, setSymbol] = React.useState(DEFAULT_SYMBOL);
    const [stake_input, setStakeInput] = React.useState(String(STAKE_LIMITS.DEFAULT));
    const [duration, setDuration] = React.useState(5);
    const [duration_unit, setDurationUnit] = React.useState<TDurationUnit>('t');
    const [barrier, setBarrier] = React.useState(5);
    const [price_barrier, setPriceBarrier] = React.useState('');
    const [is_confirm_open, setConfirmOpen] = React.useState(false);
    const [view, setView] = React.useState<'trade' | 'positions'>('trade');

    const config = TRADE_TYPES[trade_type];
    const symbolName = (code: string) => symbols.find(item => item.symbol === code)?.display_name ?? code;
    const contracts = useContractsFor(symbol);
    const rules = getTradeTypeRules(contracts.entries, trade_type);
    const units = rules?.units ?? (['t'] as TDurationUnit[]);
    const stake = Number(stake_input);
    const stake_ok = isStakeValid(stake);
    const limits = rules?.limits[duration_unit] ?? DURATION_LIMITS[duration_unit];
    const expiry_kind = getExpiryKind(duration_unit);
    const suggested_barrier = rules?.barriers[expiry_kind] ?? '';
    const currency = store.account?.currency || (client.is_logged_in && client.currency) || 'USD';

    // Even/Odd buttons on the Analysis Tool hand over a symbol and trade type; never a purchase.
    React.useEffect(() => {
        const prefill = store.takePrefill();
        if (prefill) {
            setSymbol(prefill.symbol);
            setTradeType(prefill.trade_type);
        }
    }, [store.prefill]); // eslint-disable-line react-hooks/exhaustive-deps

    // Like DTrader: only trade types the market offers, and only durations it allows.
    React.useEffect(() => {
        if (!contracts.is_loading && contracts.available.length && !contracts.available.includes(trade_type))
            setTradeType(contracts.available[0]);
    }, [contracts.is_loading, contracts.available.join(), trade_type]); // eslint-disable-line react-hooks/exhaustive-deps

    React.useEffect(() => {
        if (!units.includes(duration_unit)) setDurationUnit(units[0]);
    }, [units.join(), duration_unit]); // eslint-disable-line react-hooks/exhaustive-deps

    React.useEffect(() => {
        setDuration(value => clamp(value, limits.min, limits.max));
    }, [limits.min, limits.max]);

    // A new market, trade type or expiry starts from the barrier contracts_for suggests.
    React.useEffect(() => {
        setPriceBarrier(suggested_barrier);
    }, [symbol, trade_type, expiry_kind, suggested_barrier]);

    React.useEffect(() => {
        const current = symbols.find(item => item.symbol === symbol);
        if (symbols.length && (!current || !current.is_open)) {
            const first_open = symbols.find(item => item.is_open);
            if (first_open && first_open.symbol !== symbol) setSymbol(first_open.symbol);
        }
    }, [symbols, symbol]);

    const buildParams = (contract_type: TContractType) => {
        if (!stake_ok || !rules || !units.includes(duration_unit)) return null;
        if (config.barrier === 'price' && !price_barrier.trim()) return null;
        const range = getBarrierRange(contract_type);
        return buildProposalParams({
            stake,
            contract_type,
            currency,
            duration: clamp(duration, limits.min, limits.max),
            duration_unit,
            symbol,
            barrier:
                config.barrier === 'digit'
                    ? clamp(barrier, range.min, range.max)
                    : config.barrier === 'price'
                      ? price_barrier.trim()
                      : '',
        });
    };

    let disabled_reason = '';
    if (!store.has_token) disabled_reason = localize('Log in with Deriv to trade (see above).');
    else if (store.accounts_error) disabled_reason = store.accounts_error;
    else if (!store.account)
        disabled_reason = localize('No active {{type}} options account found.', { type: store.account_type });
    else if (store.status === 'buying') disabled_reason = localize('A trade is being placed…');
    else if (!stake_ok) disabled_reason = localize('Enter a valid stake.');
    else if (contracts.error) disabled_reason = contracts.error;
    else if (!contracts.is_loading && !rules)
        disabled_reason = localize('{{type}} is not offered on this market.', { type: config.label });
    else if (config.barrier === 'price' && !price_barrier.trim()) disabled_reason = localize('Enter a barrier.');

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
                <AppTabs
                    stacked={false}
                    active={view}
                    onChange={setView}
                    tabs={[
                        { key: 'trade', icon: 'bolt', label: localize('Trade') },
                        {
                            key: 'positions',
                            icon: 'clipboard',
                            label: store.open_positions.length
                                ? localize('Positions ({{count}})', { count: store.open_positions.length })
                                : localize('Positions'),
                        },
                    ]}
                />
                <TradingLogin />
                <TradeMessage />

                {view === 'positions' && <Positions symbolName={symbolName} />}
                {view === 'trade' && (
                    <>
                        <section className='manual-trader__card'>
                            <div className='manual-trader__row'>
                                <div
                                    className='manual-trader__segmented'
                                    role='radiogroup'
                                    aria-label={localize('Account')}
                                >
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

                            <div className='manual-trader__types' role='tablist' aria-label={localize('Trade type')}>
                                {TRADE_TYPE_ORDER.filter(
                                    type =>
                                        contracts.is_loading ||
                                        !contracts.available.length ||
                                        contracts.available.includes(type)
                                ).map(type => (
                                    <button
                                        key={type}
                                        type='button'
                                        role='tab'
                                        aria-selected={trade_type === type}
                                        className={classNames('manual-trader__type', {
                                            'manual-trader__type--active': trade_type === type,
                                        })}
                                        disabled={contracts.is_loading}
                                        onClick={() => setTradeType(type)}
                                    >
                                        <AppIcon name={TRADE_TYPES[type].icon} size={16} />
                                        <span>{TRADE_TYPES[type].label}</span>
                                    </button>
                                ))}
                            </div>

                            <div className='manual-trader__fields'>
                                <div className='manual-trader__field'>
                                    <span>
                                        <Localize i18n_default_text='Market' />
                                    </span>
                                    <MarketPicker
                                        symbols={symbols}
                                        value={symbol}
                                        onChange={setSymbol}
                                        disabled={store.is_busy}
                                    />
                                </div>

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
                                                setDuration(
                                                    clamp(Number(e.target.value) || limits.min, limits.min, limits.max)
                                                )
                                            }
                                        />
                                        <select
                                            value={duration_unit}
                                            onChange={e => setDurationUnit(e.target.value as TDurationUnit)}
                                            disabled={units.length < 2}
                                        >
                                            {units.map(unit => (
                                                <option key={unit} value={unit}>
                                                    {DURATION_LIMITS[unit].label}
                                                </option>
                                            ))}
                                        </select>
                                    </span>
                                </label>

                                {config.barrier === 'price' && (
                                    <label className='manual-trader__field'>
                                        <span>
                                            <Localize i18n_default_text='Barrier' />
                                        </span>
                                        <input
                                            type='text'
                                            inputMode='decimal'
                                            value={price_barrier}
                                            placeholder={suggested_barrier}
                                            onChange={e => setPriceBarrier(e.target.value)}
                                        />
                                    </label>
                                )}

                                {config.barrier === 'digit' && (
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
                                const barrier_invalid =
                                    config.barrier === 'digit' && (barrier < range.min || barrier > range.max);
                                return (
                                    <QuoteCard
                                        key={`${trade_type}-${contract_type}`}
                                        label={config.contract_labels[index]}
                                        contract_type={contract_type}
                                        params={barrier_invalid ? null : buildParams(contract_type)}
                                        stake={stake_ok ? stake : 0}
                                        currency={currency}
                                        can_trade={!store.needs_real_confirmation}
                                        display_name={symbolName(symbol)}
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
                    </>
                )}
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
