import React from 'react';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import { api_base } from '@/external/bot-skeleton';
import { isLegacyServerConfigured, V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { getOptionsSession } from '@/external/bot-skeleton/services/api/options-session';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { getCopyTradingStatus, maskToken, TCopyTradingStatus } from '@/utils/copy-trading';
import { Localize, localize } from '@deriv-com/translations';
import CopyTradingConfirmDialog from './components/copy-trading-confirm-dialog';
import './copy-trading.scss';

const formatSince = (ms: number): string => new Date(ms).toLocaleDateString();

const StatusBanner = ({
    status,
    load_error,
    is_not_offered,
}: {
    status: TCopyTradingStatus;
    load_error: string | null;
    is_not_offered: boolean;
}) => {
    if (status === 'logged_out') {
        return (
            <div className='copy-trading-banner' data-testid='dt_copy_trading_banner'>
                <strong>
                    <Localize i18n_default_text='Log in to use copy trading' />
                </strong>
                <span>
                    <Localize i18n_default_text='Use Log in at the top of the page. Copy trading needs your Deriv account, to share your trades or to copy another trader.' />
                </span>
            </div>
        );
    }
    if (status === 'connecting') {
        return (
            <div className='copy-trading-banner' data-testid='dt_copy_trading_banner'>
                <Localize i18n_default_text='Connecting to your account…' />
            </div>
        );
    }
    if (status === 'unavailable') {
        return (
            <div className='copy-trading-banner copy-trading-banner--warn' data-testid='dt_copy_trading_banner'>
                <strong>
                    <Localize i18n_default_text='Copy trading needs your account connection' />
                </strong>
                <span>
                    <Localize i18n_default_text="Your login didn't open a connection to your Deriv account. Log out, then use Log in at the top of the page again. Nothing on your account has been changed." />
                </span>
            </div>
        );
    }
    if (status === 'ready' && is_not_offered) {
        return (
            <div className='copy-trading-banner copy-trading-banner--warn' data-testid='dt_copy_trading_banner'>
                <strong>
                    <Localize i18n_default_text="Deriv doesn't offer copy trading on your login yet" />
                </strong>
                <span>
                    <Localize i18n_default_text="You're logged in, and this page asked Deriv over your account's own connection. Deriv answered that this connection doesn't offer copy trading, so trades can't be copied or shared from here for now. Nothing on your account has been changed. Use Refresh to ask again." />
                </span>
            </div>
        );
    }
    if (load_error) {
        return (
            <div className='copy-trading-banner copy-trading-banner--warn' data-testid='dt_copy_trading_banner'>
                {load_error}
            </div>
        );
    }
    return null;
};

const HowItWorks = () => (
    <details className='copy-trading-how'>
        <summary>
            <Localize i18n_default_text='How copy trading works' />
        </summary>
        <ol>
            <li>
                <Localize i18n_default_text='The trader turns on "Allow copiers" (real-money accounts only) and creates a read-only token.' />
            </li>
            <li>
                <Localize i18n_default_text='The trader shares that read-only token with the people who want to copy them. It can only read; it cannot trade or withdraw.' />
            </li>
            <li>
                <Localize i18n_default_text="The copier pastes the token here, optionally limits the stakes copied, and starts copying. Each of the trader's new trades is then placed on the copier's account too, wins and losses alike." />
            </li>
            <li>
                <Localize i18n_default_text='The copier can stop at any time; trades already open are not closed.' />
            </li>
        </ol>
    </details>
);

const CopyTrading = observer(() => {
    const { copy_trading, client } = useStore();
    const { isAuthorized, isAuthorizing, connectionStatus } = useApiBase();
    const {
        status,
        is_ready,
        is_not_offered,
        isOffered,
        load_error,
        allow_copiers,
        is_loading_settings,
        is_saving_allow_copiers,
        share_token,
        is_loading_tokens,
        is_creating_token,
        copiers,
        is_real_account,
        trader_token,
        min_stake,
        max_stake,
        form_error,
        traders,
        trader_id,
        stats,
        stats_error,
        is_loading_stats,
        is_starting,
        is_stopping_token,
        is_refreshing,
        since_map,
        setStatus,
        init,
        setAllowCopiers,
        createReadToken,
        setTraderToken,
        setMinStake,
        setMaxStake,
        setTraderId,
        previewStats,
        requestStartCopy,
        stopCopy,
    } = copy_trading;

    const has_legacy_token = !!V2GetActiveToken();
    // The new Deriv login (Log in at the top): the calls go over the account's own trading socket, which api_base
    // opens for the account picked in the header. Ready once that socket, not the public one, is open.
    const options_session = has_legacy_token ? null : getOptionsSession();
    const is_on_account_socket =
        !!options_session &&
        options_session.account_id === client?.loginid &&
        connectionStatus === CONNECTION_STATUS.OPENED &&
        api_base.options_account_id === options_session.account_id;
    const current_status = getCopyTradingStatus({
        has_account_connection: !!options_session || isLegacyServerConfigured(),
        // A stored login token counts too: in this app `is_logged_in` only turns on after a successful authorize.
        is_logged_in: !!client?.is_logged_in || has_legacy_token,
        is_authorizing: options_session ? !is_on_account_socket : isAuthorizing,
        is_authorized: options_session ? is_on_account_socket : isAuthorized,
    });
    // Controls stay off until the account is connected and Deriv has said it offers copy trading there.
    const can_copy = is_ready && !is_not_offered;

    React.useEffect(() => {
        setStatus(current_status);
    }, [current_status, setStatus]);

    const [is_token_visible, setTokenVisible] = React.useState(false);
    const [copied, setCopied] = React.useState(false);
    const copyShareToken = () => {
        if (!share_token) return;
        navigator.clipboard?.writeText(share_token);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div className='copy-trading'>
            <div className='copy-trading__header'>
                <span className='copy-trading__title'>
                    <AppIcon name='users' className='icon-text__icon' />
                    <Localize i18n_default_text='Copy Trading' />
                </span>
                {is_ready && (
                    <button type='button' className='copy-trading__refresh' disabled={is_refreshing} onClick={init}>
                        {is_refreshing ? (
                            <Localize i18n_default_text='Loading…' />
                        ) : (
                            <Localize i18n_default_text='Refresh' />
                        )}
                    </button>
                )}
            </div>

            <div className='copy-trading__body'>
                <StatusBanner status={status} load_error={load_error} is_not_offered={is_not_offered} />
                <HowItWorks />

                <div className='copy-trading-card'>
                    <div className='copy-trading-card__title'>
                        <Localize i18n_default_text='Share your trades' />
                    </div>

                    <div className='copy-trading-card__row copy-trading-card__row--between'>
                        <span className='copy-trading-card__label'>
                            <Localize i18n_default_text='Allow copiers' />
                        </span>
                        <button
                            type='button'
                            role='switch'
                            aria-checked={!!allow_copiers}
                            className={`copy-trading-card__toggle ${allow_copiers ? 'copy-trading-card__toggle--on' : ''}`}
                            disabled={
                                !can_copy ||
                                !is_real_account ||
                                !isOffered('get_settings') ||
                                is_saving_allow_copiers ||
                                is_loading_settings
                            }
                            onClick={() => setAllowCopiers(!allow_copiers)}
                        >
                            {allow_copiers ? <Localize i18n_default_text='On' /> : <Localize i18n_default_text='Off' />}
                        </button>
                    </div>
                    {can_copy && !is_real_account && (
                        <span className='copy-trading-card__hint'>
                            <Localize i18n_default_text='Only real-money accounts can be copied. Switch to a real account to allow copiers.' />
                        </span>
                    )}
                    {can_copy && is_real_account && !isOffered('get_settings') && (
                        <span className='copy-trading-card__hint copy-trading-card__hint--warn'>
                            <Localize i18n_default_text="Deriv doesn't offer this setting on your login's connection yet." />
                        </span>
                    )}

                    <div className='copy-trading-card__row'>
                        <span className='copy-trading-card__label'>
                            <Localize i18n_default_text='Read-only token to share' />
                        </span>
                        {share_token ? (
                            <div className='copy-trading-card__token-row'>
                                <input
                                    className='copy-trading-card__input'
                                    type='text'
                                    readOnly
                                    value={is_token_visible ? share_token : maskToken(share_token)}
                                    aria-label={localize('Read-only token to share')}
                                />
                                <button
                                    type='button'
                                    className='copy-trading-card__btn'
                                    onClick={() => setTokenVisible(v => !v)}
                                >
                                    {is_token_visible ? (
                                        <Localize i18n_default_text='Hide' />
                                    ) : (
                                        <Localize i18n_default_text='Show' />
                                    )}
                                </button>
                                <button type='button' className='copy-trading-card__btn' onClick={copyShareToken}>
                                    {copied ? (
                                        <Localize i18n_default_text='Copied!' />
                                    ) : (
                                        <Localize i18n_default_text='Copy' />
                                    )}
                                </button>
                            </div>
                        ) : (
                            <button
                                type='button'
                                className='copy-trading-card__btn copy-trading-card__btn--wide'
                                disabled={
                                    !can_copy || !isOffered('api_token') || is_loading_tokens || is_creating_token
                                }
                                onClick={createReadToken}
                            >
                                {is_creating_token ? (
                                    <Localize i18n_default_text='Creating…' />
                                ) : (
                                    <Localize i18n_default_text='Create read-only token' />
                                )}
                            </button>
                        )}
                        {can_copy && !isOffered('api_token') ? (
                            <span className='copy-trading-card__hint copy-trading-card__hint--warn'>
                                <Localize i18n_default_text="Deriv doesn't offer read-only tokens on your login's connection yet." />
                            </span>
                        ) : (
                            <span className='copy-trading-card__hint'>
                                <Localize i18n_default_text='Copiers need this token. It can only read your trades. Never share your login or a token that can trade.' />
                            </span>
                        )}
                    </div>

                    <div className='copy-trading-card__row'>
                        <span className='copy-trading-card__label'>
                            <Localize i18n_default_text='Copying you ({{count}})' values={{ count: copiers.length }} />
                        </span>
                        {copiers.length === 0 ? (
                            <span className='copy-trading-card__empty'>
                                <Localize i18n_default_text='No one is copying you yet.' />
                            </span>
                        ) : (
                            <div className='copy-trading-card__list'>
                                {copiers.map(c => (
                                    <div key={c.loginid} className='copy-trading-card__list-row'>
                                        <span>{c.loginid}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                <div className='copy-trading-card'>
                    <div className='copy-trading-card__title'>
                        <Localize i18n_default_text='Copy a trader' />
                    </div>

                    <div className='copy-trading-card__row'>
                        <label className='copy-trading-card__label' htmlFor='copy-trading-token'>
                            <Localize i18n_default_text="Trader's read-only token" />
                        </label>
                        <input
                            id='copy-trading-token'
                            className='copy-trading-card__input'
                            type='text'
                            autoComplete='off'
                            spellCheck={false}
                            value={trader_token}
                            placeholder={localize('Paste the token the trader shared')}
                            disabled={!can_copy}
                            onChange={e => setTraderToken(e.target.value)}
                        />
                    </div>

                    <div className='copy-trading-card__limits'>
                        <div className='copy-trading-card__row'>
                            <label className='copy-trading-card__label' htmlFor='copy-trading-min'>
                                <Localize i18n_default_text='Min stake (optional)' />
                            </label>
                            <input
                                id='copy-trading-min'
                                className='copy-trading-card__input'
                                type='number'
                                inputMode='decimal'
                                min='0'
                                step='any'
                                value={min_stake}
                                disabled={!can_copy}
                                onChange={e => setMinStake(e.target.value)}
                            />
                        </div>
                        <div className='copy-trading-card__row'>
                            <label className='copy-trading-card__label' htmlFor='copy-trading-max'>
                                <Localize i18n_default_text='Max stake (optional)' />
                            </label>
                            <input
                                id='copy-trading-max'
                                className='copy-trading-card__input'
                                type='number'
                                inputMode='decimal'
                                min='0'
                                step='any'
                                value={max_stake}
                                disabled={!can_copy}
                                onChange={e => setMaxStake(e.target.value)}
                            />
                        </div>
                    </div>
                    <span className='copy-trading-card__hint'>
                        <Localize i18n_default_text="Only the trader's trades with a stake inside these limits are copied. Leave them empty to copy every trade." />
                    </span>

                    {form_error && <div className='copy-trading-card__error'>{form_error}</div>}

                    <button
                        type='button'
                        className='copy-trading-card__start-btn'
                        disabled={!can_copy || !trader_token.trim() || is_starting}
                        onClick={requestStartCopy}
                    >
                        {is_starting ? (
                            <Localize i18n_default_text='Starting…' />
                        ) : (
                            <Localize i18n_default_text='Start copying' />
                        )}
                    </button>

                    <div className='copy-trading-card__row'>
                        <label className='copy-trading-card__label' htmlFor='copy-trading-id'>
                            <Localize i18n_default_text="Check a trader's results" />
                        </label>
                        <div className='copy-trading-card__token-row'>
                            <input
                                id='copy-trading-id'
                                className='copy-trading-card__input'
                                type='text'
                                autoComplete='off'
                                spellCheck={false}
                                value={trader_id}
                                placeholder={localize('Login ID, e.g. CR1234567')}
                                disabled={!can_copy}
                                onChange={e => setTraderId(e.target.value)}
                            />
                            <button
                                type='button'
                                className='copy-trading-card__btn'
                                disabled={!can_copy || !trader_id.trim() || is_loading_stats}
                                onClick={previewStats}
                            >
                                {is_loading_stats ? (
                                    <Localize i18n_default_text='Loading…' />
                                ) : (
                                    <Localize i18n_default_text='View stats' />
                                )}
                            </button>
                        </div>
                        <span className='copy-trading-card__hint'>
                            <Localize i18n_default_text='Ask the trader for their login ID. Stats are only shown for traders who allow copiers.' />
                        </span>
                    </div>

                    {stats_error && <div className='copy-trading-card__error'>{stats_error}</div>}

                    {stats && (
                        <div className='copy-trading-stats' data-testid='dt_copy_trading_stats'>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Win rate' />
                                </span>
                                <span className='copy-trading-stats__value'>
                                    {stats.total_trades
                                        ? `${((stats.trades_profitable / stats.total_trades) * 100).toFixed(1)}%`
                                        : '—'}
                                </span>
                            </div>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Total trades' />
                                </span>
                                <span className='copy-trading-stats__value'>{stats.total_trades ?? '—'}</span>
                            </div>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Avg profit' />
                                </span>
                                <span className='copy-trading-stats__value'>
                                    {stats.avg_profit != null ? `${stats.avg_profit.toFixed(2)}%` : '—'}
                                </span>
                            </div>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Avg loss' />
                                </span>
                                <span className='copy-trading-stats__value'>
                                    {stats.avg_loss != null ? `${stats.avg_loss.toFixed(2)}%` : '—'}
                                </span>
                            </div>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Copiers' />
                                </span>
                                <span className='copy-trading-stats__value'>{stats.copiers ?? '—'}</span>
                            </div>
                            <div className='copy-trading-stats__item'>
                                <span className='copy-trading-stats__label'>
                                    <Localize i18n_default_text='Active since' />
                                </span>
                                <span className='copy-trading-stats__value'>
                                    {stats.active_since
                                        ? new Date(stats.active_since * 1000).toLocaleDateString()
                                        : '—'}
                                </span>
                            </div>
                        </div>
                    )}

                    <div className='copy-trading-card__row'>
                        <span className='copy-trading-card__label'>
                            <Localize
                                i18n_default_text='You are copying ({{count}})'
                                values={{ count: traders.length }}
                            />
                        </span>
                        {traders.length === 0 ? (
                            <span className='copy-trading-card__empty'>
                                <Localize i18n_default_text="You're not copying anyone yet." />
                            </span>
                        ) : (
                            <div className='copy-trading-card__list'>
                                {traders.map(t => (
                                    <div key={t.token ?? t.loginid} className='copy-trading-card__list-row'>
                                        <div className='copy-trading-card__list-main'>
                                            <span className='copy-trading-card__list-token'>
                                                {t.loginid ?? (t.token ? maskToken(t.token) : '—')}
                                            </span>
                                            <span className='copy-trading-card__list-since'>
                                                {t.token && since_map[t.token] ? (
                                                    <Localize
                                                        i18n_default_text='Since {{date}}'
                                                        values={{ date: formatSince(since_map[t.token]) }}
                                                    />
                                                ) : (
                                                    t.token && maskToken(t.token)
                                                )}
                                            </span>
                                        </div>
                                        <button
                                            type='button'
                                            className='copy-trading-card__stop-btn'
                                            disabled={!t.token || is_stopping_token === t.token}
                                            onClick={() => t.token && stopCopy(t.token)}
                                        >
                                            {is_stopping_token === t.token ? (
                                                <Localize i18n_default_text='Stopping…' />
                                            ) : (
                                                <Localize i18n_default_text='Stop' />
                                            )}
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <CopyTradingConfirmDialog />
        </div>
    );
});

export default CopyTrading;
