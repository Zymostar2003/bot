import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { getOAuthConfig, startOAuthLogin } from '@/utils/deriv-oauth/deriv-oauth';
import { Localize, localize } from '@deriv-com/translations';
import { manual_trader_store as store } from './manual-trader-store';
import { setOptionsAccessToken } from './options-auth';

// Login panel for Deriv's new options API (separate from the legacy header login, which Bot Builder still uses).
const TradingLogin = observer(() => {
    const [error, setError] = React.useState('');
    const [is_redirecting, setRedirecting] = React.useState(false);
    const { is_configured } = getOAuthConfig();

    if (!store.has_token) {
        return (
            <section className='manual-trader__notice' role='status'>
                <p>{store.signed_out_reason || localize('Log in to trade. Quotes are live below.')}</p>
                {is_configured ? (
                    <button
                        type='button'
                        className='manual-trader__login'
                        disabled={is_redirecting}
                        onClick={async () => {
                            setError('');
                            setRedirecting(true);
                            try {
                                await startOAuthLogin('/#manual_trader');
                            } catch (e) {
                                setRedirecting(false);
                                setError(e instanceof Error ? e.message : localize('Could not start the login.'));
                            }
                        }}
                    >
                        {is_redirecting ? localize('Opening Deriv…') : localize('Log in with Deriv to trade')}
                    </button>
                ) : (
                    <p className='manual-trader__hint'>
                        <Localize i18n_default_text='Trading login unavailable. Buying is off.' />
                    </p>
                )}
                {error && <p className='manual-trader__error'>{error}</p>}
            </section>
        );
    }

    return (
        <section className='manual-trader__card'>
            <div className='manual-trader__row manual-trader__row--spread'>
                <h3 className='manual-trader__card-title'>
                    <Localize i18n_default_text='Trading accounts' />
                </h3>
                <button
                    type='button'
                    className='manual-trader__link'
                    disabled={store.is_busy}
                    onClick={() => setOptionsAccessToken(null)}
                >
                    <Localize i18n_default_text='Log out of trading' />
                </button>
            </div>
            {store.is_loading_accounts && (
                <p className='manual-trader__hint'>
                    <Localize i18n_default_text='Loading your accounts…' />
                </p>
            )}
            {store.accounts_error && <p className='manual-trader__error'>{store.accounts_error}</p>}
            {!store.is_loading_accounts && !store.accounts_error && !store.accounts.length && (
                <p className='manual-trader__hint'>
                    <Localize i18n_default_text='No options accounts found for this login.' />
                </p>
            )}
            <ul className='manual-trader__accounts'>
                {store.accounts.map(account => (
                    <li
                        key={account.account_id}
                        className={classNames('manual-trader__account', {
                            'manual-trader__account--selected': account.account_id === store.account?.account_id,
                        })}
                    >
                        <span
                            className={`manual-trader__account-type manual-trader__account-type--${account.account_type}`}
                        >
                            {account.account_type === 'demo' ? localize('Demo') : localize('Real')}
                        </span>
                        <span>{account.account_id}</span>
                        <span className='manual-trader__account-balance'>
                            {`${Number(account.balance).toFixed(2)} ${account.currency}`}
                        </span>
                        {account.status !== 'active' && (
                            <span className='manual-trader__hint'>
                                <Localize i18n_default_text='Inactive' />
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
});

export default TradingLogin;
