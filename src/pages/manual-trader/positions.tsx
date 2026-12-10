import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import AppTabs from '@/components/shared/app-tabs';
import { Localize, localize } from '@deriv-com/translations';
import { getContractName, getRemaining } from './contract-labels';
import { manual_trader_store as store, TClosedPosition, TPosition } from './manual-trader-store';
import './positions.scss';

type TPositionsTab = 'open' | 'closed';

const money = (amount: number, currency: string, has_sign = false) =>
    `${has_sign && amount > 0 ? '+' : ''}${amount.toFixed(2)} ${currency}`;

// Re-renders open cards once a second so their countdowns move.
const useNowSeconds = (is_on: boolean) => {
    const [now, setNow] = React.useState(() => Math.floor(Date.now() / 1000));
    React.useEffect(() => {
        if (!is_on) return undefined;
        const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
        return () => clearInterval(timer);
    }, [is_on]);
    return now;
};

type TCardProps = {
    position: TPosition | TClosedPosition;
    symbolName: (symbol: string) => string;
    now?: number;
};

// Ported from DTrader's ContractCard: trade type and status on top, stake and symbol, profit/loss, and a
// Close button while the contract can be sold.
const ContractCard = observer(({ position, symbolName, now = 0 }: TCardProps) => {
    const open = 'is_valid_to_sell' in position ? position : null;
    const is_closed = !open || open.is_sold;
    const status = is_closed ? '' : getRemaining(open, now);
    const name = getContractName(position.contract_type, position.shortcode);

    return (
        <li
            className={classNames('mt-contract-card', {
                'mt-contract-card--won': position.profit > 0,
                'mt-contract-card--lost': position.profit < 0,
            })}
        >
            <div className='mt-contract-card__row'>
                <span className='mt-contract-card__type'>{name}</span>
                <span className={classNames('mt-contract-card__tag', { 'mt-contract-card__tag--closed': is_closed })}>
                    {is_closed ? (
                        <Localize i18n_default_text='Closed' />
                    ) : (
                        <>
                            <AppIcon name='timer' size={12} />
                            {status || localize('Open')}
                        </>
                    )}
                </span>
            </div>
            <div className='mt-contract-card__row'>
                <span className='mt-contract-card__symbol'>
                    {position.display_name || symbolName(position.underlying_symbol)}
                </span>
                <span className='mt-contract-card__stake'>{money(position.buy_price, position.currency)}</span>
            </div>
            <div className='mt-contract-card__row'>
                <span className='mt-contract-card__id'>#{position.contract_id}</span>
                <span className='mt-contract-card__profit'>{money(position.profit, position.currency, true)}</span>
            </div>
            {open && !open.is_sold && open.is_valid_to_sell && (
                <button
                    type='button'
                    className='mt-contract-card__close'
                    disabled={open.is_sell_requested}
                    onClick={() => store.sell(open.contract_id)}
                >
                    {open.is_sell_requested ? (
                        localize('Closing…')
                    ) : (
                        <Localize
                            i18n_default_text='Close at {{price}}'
                            values={{ price: money(open.bid_price ?? 0, open.currency) }}
                        />
                    )}
                </button>
            )}
        </li>
    );
});

const Positions = observer(({ symbolName }: { symbolName: (symbol: string) => string }) => {
    const [tab, setTab] = React.useState<TPositionsTab>('open');
    const now = useNowSeconds(tab === 'open' && store.open_positions.length > 0);
    const { account } = store;

    React.useEffect(() => {
        if (!account) return;
        if (tab === 'open') store.startTracking();
        else store.loadClosed();
    }, [tab, account?.account_id]); // eslint-disable-line react-hooks/exhaustive-deps

    const list = tab === 'open' ? store.positions : store.closed;
    // Open: only contracts still running (settled cards linger a few seconds). Closed: the listed trades.
    const total = tab === 'open' ? store.open_profit : store.closed.reduce((sum, p) => sum + p.profit, 0);
    const currency = account?.currency ?? '';

    let empty = '';
    if (!store.has_token) empty = localize('Log in to see your trades.');
    else if (!account) empty = store.accounts_error || localize('No active trading account.');
    else if (tab === 'open' && store.tracking_error) empty = store.tracking_error;
    else if (tab === 'closed' && store.closed_error) empty = store.closed_error;
    else if (tab === 'closed' && store.is_loading_closed && !list.length) empty = localize('Loading…');
    else if (!list.length) empty = tab === 'open' ? localize('No open trades.') : localize('No closed trades yet.');

    return (
        <section className='mt-positions'>
            <AppTabs
                stacked={false}
                active={tab}
                onChange={setTab}
                tabs={[
                    {
                        key: 'open',
                        icon: 'play',
                        label: `${localize('Open')}${store.open_positions.length ? ` (${store.open_positions.length})` : ''}`,
                    },
                    { key: 'closed', icon: 'check-circle', label: localize('Closed') },
                ]}
            />
            {!empty && (
                <div className='mt-positions__total'>
                    <span>
                        {tab === 'open' ? (
                            <Localize i18n_default_text='Total profit/loss' />
                        ) : (
                            <Localize i18n_default_text='Last 50 trades' />
                        )}
                    </span>
                    <strong
                        className={classNames({
                            'mt-positions__total--won': total > 0,
                            'mt-positions__total--lost': total < 0,
                        })}
                    >
                        {money(total, currency, true)}
                    </strong>
                </div>
            )}
            {empty ? (
                <p className='mt-positions__empty'>{empty}</p>
            ) : (
                <ul className='mt-positions__list'>
                    {list.map(position => (
                        <ContractCard
                            key={position.contract_id}
                            position={position}
                            symbolName={symbolName}
                            now={now}
                        />
                    ))}
                </ul>
            )}
        </section>
    );
});

export default Positions;
