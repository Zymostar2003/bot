import React from 'react';
import clsx from 'clsx';
import { observer } from 'mobx-react-lite';
import { CurrencyIcon } from '@/components/currency/currency-icon';
import { useStore } from '@/hooks/useStore';
import { options_account_store as store } from '@/utils/options-trading/account-store';
import { setOptionsAccessToken, TOptionsAccount } from '@/utils/options-trading/options-auth';
import { LegacyChevronDown2pxIcon, LegacyChevronUp2pxIcon } from '@deriv/quill-icons/Legacy';
import { Localize, localize } from '@deriv-com/translations';
import './deriv-account-badge.scss';

export const formatBalance = (account: TOptionsAccount) =>
    `${Number(account.balance || 0).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    })} ${account.currency}`;

const accountLabel = (account: TOptionsAccount) =>
    account.account_type === 'real' ? localize('Real') : localize('Demo');

// Deriv's own look: the demo coin for a demo account, else the currency's coin.
const AccountIcon = ({ account }: { account: TOptionsAccount }) => (
    <span className='deriv-account__icon' aria-hidden>
        <CurrencyIcon currency={account.currency} isVirtual={account.account_type !== 'real'} />
    </span>
);

// Header view of the new Deriv login, styled like Deriv's account switcher: the account's coin, the balance and an
// arrow; it opens a demo/real switch and Log out.
// One login for the whole site: Bot Builder and the DTrader tab trade on the account picked here.
const DerivAccountBadge = observer(() => {
    const [is_open, setOpen] = React.useState(false);
    const ref = React.useRef<HTMLDivElement>(null);
    const { account, accounts, is_loading_accounts, accounts_error } = store;
    // The bot trades on the selected account: no switching or logging out while it runs.
    // Same condition as Bot Builder's Stop button: running, or a contract still open.
    const is_bot_running = !!useStore()?.run_panel?.is_stop_button_visible;
    const is_locked = is_bot_running;
    const active = accounts.filter(item => item.status === 'active');

    React.useEffect(() => {
        if (!is_open) return;
        const close = (event: MouseEvent | KeyboardEvent) => {
            if (event instanceof KeyboardEvent ? event.key === 'Escape' : !ref.current?.contains(event.target as Node))
                setOpen(false);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', close);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', close);
        };
    }, [is_open]);

    let summary: React.ReactNode;
    if (account) {
        summary = (
            <>
                <AccountIcon account={account} />
                <span className='deriv-account__balance'>{formatBalance(account)}</span>
            </>
        );
    } else if (is_loading_accounts) {
        summary = <span className='deriv-account__balance'>{localize('Loading…')}</span>;
    } else {
        summary = <span className='deriv-account__balance'>{localize('Deriv account')}</span>;
    }

    return (
        <div className='deriv-account' ref={ref}>
            <button
                type='button'
                className='deriv-account__button'
                aria-haspopup='menu'
                aria-expanded={is_open}
                aria-label={account ? `${accountLabel(account)} ${formatBalance(account)}` : undefined}
                onClick={() => setOpen(open => !open)}
            >
                {summary}
                <span className='deriv-account__caret' aria-hidden>
                    {is_open ? <LegacyChevronUp2pxIcon iconSize='xs' /> : <LegacyChevronDown2pxIcon iconSize='xs' />}
                </span>
            </button>
            {is_open && (
                <div className='deriv-account__menu' role='menu'>
                    {accounts_error && <p className='deriv-account__error'>{accounts_error}</p>}
                    {is_bot_running && (
                        <p className='deriv-account__hint'>
                            <Localize i18n_default_text='Stop your bot to switch accounts.' />
                        </p>
                    )}
                    {active.map(item => (
                        <button
                            key={item.account_id}
                            type='button'
                            role='menuitemradio'
                            aria-checked={item.account_id === account?.account_id}
                            className={clsx('deriv-account__item', {
                                'deriv-account__item--selected': item.account_id === account?.account_id,
                            })}
                            disabled={is_locked}
                            onClick={() => {
                                store.setAccountType(item.account_type);
                                setOpen(false);
                            }}
                        >
                            <AccountIcon account={item} />
                            <span className='deriv-account__item-name'>
                                {accountLabel(item)}
                                <small>{item.account_id}</small>
                            </span>
                            <span className='deriv-account__item-balance'>{formatBalance(item)}</span>
                        </button>
                    ))}
                    {!is_loading_accounts && !accounts_error && !active.length && (
                        <p className='deriv-account__hint'>
                            <Localize i18n_default_text='No options accounts found for this login.' />
                        </p>
                    )}
                    <div className='deriv-account__actions'>
                        <button
                            type='button'
                            className='deriv-account__link'
                            disabled={is_loading_accounts}
                            onClick={() => store.loadAccounts()}
                        >
                            <Localize i18n_default_text='Refresh' />
                        </button>
                        <button
                            type='button'
                            role='menuitem'
                            className='deriv-account__link deriv-account__link--logout'
                            disabled={is_locked}
                            onClick={() => {
                                setOpen(false);
                                setOptionsAccessToken(null);
                            }}
                        >
                            <Localize i18n_default_text='Log out' />
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
});

export default DerivAccountBadge;
