import React from 'react';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import { manual_trader_store } from '@/pages/manual-trader/manual-trader-store';
import {
    hasOptionsAccessToken,
    onOptionsAuthChange,
    setOptionsAccessToken,
    shareSessionWith,
} from '@/pages/manual-trader/options-auth';
import { startOAuthLogin } from '@/utils/deriv-oauth/deriv-oauth';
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
// 'dtrader:logout') instead of leaving the site. Messages are taken only from that frame at DTrader's origin, and
// the login is sent only to that origin.
export type TDTraderMessage = { type?: string };

export const handleDTraderMessage = (
    event: MessageEvent<TDTraderMessage>,
    {
        origin,
        frame,
        account_id,
        login,
    }: { origin: string; frame: Window | null | undefined; account_id?: string; login: () => void }
) => {
    if (!frame || event.origin !== origin || event.source !== frame) return;
    const type = event.data?.type;
    if (type === 'dtrader:ready') shareSessionWith(frame, origin, account_id);
    else if (type === 'dtrader:login') login();
    else if (type === 'dtrader:logout') setOptionsAccessToken(null);
};

const DTrader = observer(() => {
    const url = getDTraderUrl();
    const origin = url ? new URL(url).origin : '';
    const frame = React.useRef<HTMLIFrameElement>(null);
    const [has_token, setHasToken] = React.useState(hasOptionsAccessToken());
    // Reloads DTrader whenever this site logs in or out, so it picks the change up.
    const [session, setSession] = React.useState(0);

    React.useEffect(
        () =>
            onOptionsAuthChange(() => {
                setHasToken(hasOptionsAccessToken());
                setSession(n => n + 1);
            }),
        []
    );

    const { account, account_type, is_real_confirmed, is_loading_accounts } = manual_trader_store;
    // The header's account, but real only once confirmed there; otherwise DTrader opens on demo.
    const account_id = account && (account_type === 'demo' || is_real_confirmed) ? account.account_id : undefined;

    React.useEffect(() => {
        if (!origin) return undefined;
        const onMessage = (event: MessageEvent<TDTraderMessage>) =>
            handleDTraderMessage(event, {
                origin,
                frame: frame.current?.contentWindow,
                account_id,
                login: () => startOAuthLogin('/#dtrader').catch(() => undefined),
            });
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [origin, account_id]);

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

    // Wait for the accounts so DTrader opens once, on the right account.
    if (has_token && is_loading_accounts) {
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
