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
type TDTraderMessage = { type?: string; account_id?: unknown; balance?: unknown };

// DTrader says 'dtrader:ready' from the top of its page, so a frame that hasn't said it by then never loaded (no
// connection to DTrader's server, which Chrome shows as a broken-page icon). The tab then offers Retry and tries
// again by itself, sooner at first, and at once when the connection comes back or the page is shown again.
export const READY_TIMEOUT_MS = 15_000;
export const RETRY_DELAYS_MS = [15_000, 30_000, 60_000];

export const handleDTraderMessage = (
    event: MessageEvent<TDTraderMessage>,
    {
        origin,
        frame,
        account_id,
        is_dark = false,
        login,
        onReady,
    }: {
        origin: string;
        frame: Window | null | undefined;
        account_id?: string;
        is_dark?: boolean;
        login: () => void;
        onReady?: () => void;
    }
) => {
    if (!frame || event.origin !== origin || event.source !== frame) return;
    const type = event.data?.type;
    // The theme goes with the session, so DTrader starts in this site's light or dark mode.
    if (type === 'dtrader:ready') {
        shareSessionWith(frame, origin, account_id, { dark: is_dark });
        onReady?.();
    } else if (type === 'dtrader:login') login();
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

    // Whether the current frame has said it loaded. 'failed' after READY_TIMEOUT_MS without it.
    const [load_state, setLoadState] = React.useState<'loading' | 'ready' | 'failed'>('loading');
    const failures = React.useRef(0);
    const frame_key = `${session}:${account_id ?? ''}`;
    // Wait for the accounts so DTrader opens once, on the right account. Only the first time: the header refreshes
    // the accounts after every trade to update the balance, and that must not reload DTrader.
    const waiting_for_accounts = has_token && is_loading_accounts && !accounts.length;
    const retry = React.useCallback(() => setSession(n => n + 1), []);

    React.useEffect(() => {
        if (!origin || waiting_for_accounts) return undefined;
        setLoadState(state => (state === 'failed' ? state : 'loading'));
        const timer = window.setTimeout(() => {
            setLoadState(state => (state === 'ready' ? state : 'failed'));
        }, READY_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [origin, frame_key, waiting_for_accounts]);

    React.useEffect(() => {
        if (load_state === 'ready') failures.current = 0;
        if (load_state !== 'failed') return undefined;
        const delay = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
        failures.current += 1;
        const timer = window.setTimeout(retry, delay);
        const onVisible = () => document.visibilityState === 'visible' && retry();
        window.addEventListener('online', retry);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener('online', retry);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [load_state, frame_key, retry]);

    React.useEffect(() => {
        if (!origin) return undefined;
        const onMessage = (event: MessageEvent<TDTraderMessage>) =>
            handleDTraderMessage(event, {
                origin,
                frame: frame.current?.contentWindow,
                account_id,
                is_dark: is_dark_mode_on,
                login: () => startOAuthLogin('/#dtrader').catch(() => undefined),
                onReady: () => setLoadState('ready'),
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

    if (waiting_for_accounts) {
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
                key={frame_key}
                ref={frame}
                src={url}
                title={localize('DTrader')}
                allow='clipboard-write; fullscreen'
            />
            {load_state === 'failed' && (
                <div className='dtrader-tab__failed' role='alert'>
                    <AppIcon name='warning' size={24} />
                    <p>
                        <Localize i18n_default_text="DTrader couldn't load. Check your connection." />
                    </p>
                    <p className='dtrader-tab__failed-hint'>
                        <Localize i18n_default_text='Trying again automatically…' />
                    </p>
                    <button type='button' className='dtrader-tab__retry' onClick={retry}>
                        <Localize i18n_default_text='Retry now' />
                    </button>
                </div>
            )}
        </div>
    );
});

export default DTrader;
