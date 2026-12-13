import React from 'react';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import { useStore } from '@/hooks/useStore';
import { startOAuthLogin } from '@/utils/deriv-oauth/deriv-oauth';
import { onNetworkRestored } from '@/utils/network-recovery';
import { options_account_store } from '@/utils/options-trading/account-store';
import {
    hasOptionsAccessToken,
    onOptionsAuthChange,
    setOptionsAccessToken,
    shareSessionWith,
} from '@/utils/options-trading/options-auth';
import { Localize, localize } from '@deriv-com/translations';
import './dtrader.scss';

// The full DTrader app (deployed separately from the dtrader-template repository) shown inside the bot.
// Its address comes from the DTRADER_URL build variable; that site must list this bot's address in
// its embed allow-list (brand.config.json embed.allowed_parent_origins or EMBED_ALLOWED_ORIGINS).
export const getDTraderUrl = (value = process.env.DTRADER_URL) => {
    try {
        const url = new URL(String(value ?? '').trim());
        return url.protocol === 'https:' ? url.toString() : '';
    } catch {
        return '';
    }
};

// One login for the whole site. Framed here, DTrader asks for the session ('dtrader:ready') and gets this site's
// login with the account picked in the header; its Log in and Log out buttons come back here ('dtrader:login',
// 'dtrader:logout') instead of leaving the site, and its balance updates ('dtrader:balance') reach the header,
// which is the one wallet shown (DTrader hides its own account header when framed). Messages are taken only from that frame at DTrader's origin, and
// the login is sent only to that origin.
export type TDTraderMessage = { type?: string; account_id?: unknown; balance?: unknown };

export const handleDTraderMessage = (
    event: MessageEvent<TDTraderMessage>,
    {
        origin,
        frame,
        account_id,
        is_dark = false,
        login,
    }: { origin: string; frame: Window | null | undefined; account_id?: string; is_dark?: boolean; login: () => void }
) => {
    if (!frame || event.origin !== origin || event.source !== frame) return;
    const type = event.data?.type;
    // The theme goes with the session, so DTrader starts in this site's light or dark mode.
    if (type === 'dtrader:ready') shareSessionWith(frame, origin, account_id, { dark: is_dark });
    else if (type === 'dtrader:login') login();
    else if (type === 'dtrader:logout') setOptionsAccessToken(null);
    else if (type === 'dtrader:balance') {
        const { account_id, balance } = event.data ?? {};
        if (typeof account_id === 'string' && typeof balance === 'number' && Number.isFinite(balance))
            options_account_store.setAccountBalance(account_id, balance);
    }
};

const DTrader = observer(() => {
    const url = getDTraderUrl();
    const origin = url ? new URL(url).origin : '';
    const frame = React.useRef<HTMLIFrameElement>(null);
    const [has_token, setHasToken] = React.useState(hasOptionsAccessToken());
    // Reloads DTrader whenever this site logs in or out, so it picks the change up, or reconnects.
    const [session, setSession] = React.useState(0);

    React.useEffect(
        () =>
            onOptionsAuthChange(() => {
                setHasToken(hasOptionsAccessToken());
                setSession(n => n + 1);
            }),
        []
    );

    // Back online while a bot runs (the page isn't refreshed then): reload DTrader so it reconnects.
    React.useEffect(() => onNetworkRestored(() => setSession(n => n + 1)), []);

    const { ui } = useStore();
    const { is_dark_mode_on } = ui;
    const { account, accounts, is_loading_accounts } = options_account_store;
    // The account picked in the header (Demo unless Real was picked there).
    const account_id = account?.account_id;

    React.useEffect(() => {
        if (!origin) return undefined;
        const onMessage = (event: MessageEvent<TDTraderMessage>) =>
            handleDTraderMessage(event, {
                origin,
                frame: frame.current?.contentWindow,
                account_id,
                is_dark: is_dark_mode_on,
                login: () => startOAuthLogin('/#dtrader').catch(() => undefined),
            });
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [origin, account_id, is_dark_mode_on]);

    // Switching this site's theme switches DTrader's too, without reloading it.
    React.useEffect(() => {
        if (origin) frame.current?.contentWindow?.postMessage({ type: 'dtrader:theme', dark: is_dark_mode_on }, origin);
    }, [origin, is_dark_mode_on]);

    if (!url) {
        return (
            <div className='dtrader-tab dtrader-tab--empty'>
                <AppIcon name='warning' size={24} />
                <p>
                    <Localize i18n_default_text='DTrader is not connected yet.' />
                </p>
            </div>
        );
    }

    // Wait for the accounts so DTrader opens once, on the right account. Only the first time: the header refreshes
    // the accounts after every trade to update the balance, and that must not reload DTrader.
    if (has_token && is_loading_accounts && !accounts.length) {
        return (
            <div className='dtrader-tab dtrader-tab--empty'>
                <p>
                    <Localize i18n_default_text='Loading your accounts…' />
                </p>
            </div>
        );
    }

    return (
        <div className='dtrader-tab'>
            <iframe
                key={`${session}:${account_id ?? ''}`}
                ref={frame}
                src={url}
                title={localize('DTrader')}
                allow='clipboard-write; fullscreen'
            />
        </div>
    );
});

export default DTrader;
