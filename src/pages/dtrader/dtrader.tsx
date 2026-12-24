import React from 'react';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import { useHideChatBubble } from '@/components/social-chat/chat-bubble-place';
import { useStore } from '@/hooks/useStore';
import { debugLog } from '@/utils/debug-console';
import { startOAuthLogin } from '@/utils/deriv-oauth/deriv-oauth';
import { fetchWithTimeout } from '@/utils/fetch-with-timeout';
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
const PROBE_TIMEOUT_MS = 10_000;

/**
 * What DTrader's server answers when asked directly, after the frame didn't load:
 * - 'reachable': DTrader's page, so the server is fine and the frame didn't start it;
 * - 'check': a security check ("Verifying your browser") in place of DTrader;
 * - 'refused': something other than DTrader (an error, or a check that keeps its answer from this site);
 * - 'unreachable': nothing (no connection to it).
 */
export type TDTraderProbe = { result: 'reachable' | 'check' | 'refused' | 'unreachable'; detail: string };

export const probeDTrader = async (url: string, timeout_ms = PROBE_TIMEOUT_MS): Promise<TDTraderProbe> => {
    const init: RequestInit = { cache: 'no-store', credentials: 'omit' };
    try {
        const response = await fetchWithTimeout(url, init, timeout_ms);
        const page = await response.text().catch(() => '');
        if (/Security Checkpoint/i.test(page))
            return { result: 'check', detail: `a security check (HTTP ${response.status})` };
        if (response.ok && page.includes('dtrader:ready'))
            return { result: 'reachable', detail: `DTrader's page (HTTP ${response.status})` };
        return { result: 'refused', detail: `HTTP ${response.status}` };
    } catch {
        // DTrader's page lets this site read it. An answer that doesn't (Vercel's security check) fails here just like
        // a lost connection; asked again without reading the answer, the request succeeds if anything answered.
        try {
            await fetchWithTimeout(url, { ...init, mode: 'no-cors' }, timeout_ms);
            return { result: 'refused', detail: 'an answer this site may not read (often a security check)' };
        } catch (error) {
            return { result: 'unreachable', detail: `no answer (${error instanceof Error ? error.message : error})` };
        }
    }
};

const describeProbe = ({ result }: TDTraderProbe) => {
    if (result === 'unreachable') return localize("No answer from DTrader's site.");
    if (result === 'check') return localize("DTrader's site sent a browser check instead of DTrader.");
    if (result === 'refused') return localize("DTrader's site answered, but didn't send DTrader.");
    return localize("DTrader's site works; your browser didn't start it inside this page.");
};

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
    // On phones DTrader fills the screen down to its own Buy button and menu, and this tab has no Run bar for the
    // community chat's bubble to dock in, so the bubble steps aside while DTrader shows.
    useHideChatBubble();
    const url = getDTraderUrl();
    const origin = url ? new URL(url).origin : '';
    const frame = React.useRef<HTMLIFrameElement | null>(null);
    const [has_token, setHasToken] = React.useState(hasOptionsAccessToken());
    // Reloads DTrader whenever this site logs in or out, so it picks the change up, or to try again.
    const [session, setSession] = React.useState(0);
    // Why the next frame opens, for the debug log.
    const open_reason = React.useRef('first time');
    const reload = React.useCallback((why: string) => {
        open_reason.current = why;
        setSession(n => n + 1);
    }, []);

    // Whether the frame shows DTrader now: it said it's ready and hasn't loaded another page since.
    const showing = React.useRef(false);
    // Whether it said so since its last page finished loading (Chrome's error page and a security check never do).
    const ready_since_load = React.useRef(false);
    const opened_at = React.useRef(0);
    const seconds = () => ((Date.now() - opened_at.current) / 1000).toFixed(1);
    // Starts the wait for DTrader over when the frame turned to another page (see onFrameLoad).
    const [watch, setWatch] = React.useState(0);
    // What DTrader's server answered when the frame last failed, shown with the Retry button.
    const [probe, setProbe] = React.useState<TDTraderProbe | null>(null);
    const is_mounted = React.useRef(true);
    React.useEffect(
        () => () => {
            is_mounted.current = false;
        },
        []
    );
    // A new frame (one for every frame_key) hasn't shown DTrader yet. Noted as React puts it in the page, before any
    // message from it can arrive: an effect runs later, and could undo a quick 'dtrader:ready'.
    const setFrame = React.useCallback((element: HTMLIFrameElement | null) => {
        frame.current = element;
        if (!element) return;
        showing.current = false;
        ready_since_load.current = false;
        opened_at.current = Date.now();
    }, []);

    React.useEffect(
        () =>
            onOptionsAuthChange(() => {
                setHasToken(hasOptionsAccessToken());
                reload(hasOptionsAccessToken() ? 'logged in' : 'logged out');
            }),
        [reload]
    );

    // The connection came back without a page refresh. DTrader reconnects by itself, so a frame showing it is left
    // alone: reloading it would start it over, on a phone often while the connection is still unsteady. A frame that
    // doesn't show it gets another try at once.
    React.useEffect(
        () =>
            onNetworkRestored(() => {
                if (showing.current) debugLog('dtrader', 'connection back: DTrader reconnects by itself');
                else reload('connection back');
            }),
        [reload]
    );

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

    // A new frame: say why it opened.
    React.useEffect(() => {
        if (!origin || waiting_for_accounts) return;
        debugLog('dtrader', `opening DTrader (${open_reason.current})`);
        open_reason.current = 'account changed';
    }, [origin, frame_key, waiting_for_accounts]);

    // Without 'dtrader:ready' by READY_TIMEOUT_MS the tab says DTrader couldn't load, and asks DTrader's server
    // directly to say why (in the tab and the debug log).
    React.useEffect(() => {
        if (!origin || waiting_for_accounts) return undefined;
        setLoadState(state => (state === 'failed' ? state : showing.current ? 'ready' : 'loading'));
        const timer = window.setTimeout(() => {
            if (showing.current) return;
            setLoadState('failed');
            debugLog('dtrader', `no word from DTrader ${READY_TIMEOUT_MS / 1000}s after opening it: asking its server`);
            probeDTrader(url).then(result => {
                debugLog('dtrader', `DTrader's server sent ${result.detail}`);
                if (is_mounted.current) setProbe(result);
            });
        }, READY_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [origin, url, frame_key, waiting_for_accounts, watch]);

    React.useEffect(() => {
        if (load_state === 'ready') failures.current = 0;
        if (load_state !== 'failed') return undefined;
        const delay = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
        failures.current += 1;
        const timer = window.setTimeout(() => reload('trying again'), delay);
        const onOnline = () => reload('online again');
        const onVisible = () => document.visibilityState === 'visible' && reload('page shown again');
        window.addEventListener('online', onOnline);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener('online', onOnline);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [load_state, frame_key, reload]);

    // Every page load in the frame ends here. DTrader says it's ready long before (from the top of its page), so a
    // load without that means the frame now shows another page: Chrome's error page or a security check. The tab then
    // waits for DTrader again, and says it couldn't load if it doesn't come.
    const onFrameLoad = () => {
        const said_ready = ready_since_load.current;
        ready_since_load.current = false;
        if (said_ready) return;
        debugLog('dtrader', `the frame loaded a page that isn't DTrader (${seconds()}s after opening it)`);
        showing.current = false;
        setWatch(n => n + 1);
    };

    React.useEffect(() => {
        if (!origin) return undefined;
        const onMessage = (event: MessageEvent<TDTraderMessage>) =>
            handleDTraderMessage(event, {
                origin,
                frame: frame.current?.contentWindow,
                account_id,
                is_dark: is_dark_mode_on,
                login: () => startOAuthLogin('/#dtrader').catch(() => undefined),
                onReady: () => {
                    debugLog(
                        'dtrader',
                        showing.current ? 'DTrader started again' : `DTrader ready after ${seconds()}s`
                    );
                    showing.current = true;
                    ready_since_load.current = true;
                    setLoadState('ready');
                    setProbe(null);
                },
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
                ref={setFrame}
                src={url}
                title={localize('DTrader')}
                allow='clipboard-write; fullscreen'
                onLoad={onFrameLoad}
            />
            {load_state === 'failed' && (
                <div className='dtrader-tab__failed' role='alert'>
                    <AppIcon name='warning' size={24} />
                    <p>
                        {!probe || probe.result === 'unreachable' ? (
                            <Localize i18n_default_text="DTrader couldn't load. Check your connection." />
                        ) : (
                            <Localize i18n_default_text="DTrader couldn't load inside this page." />
                        )}
                    </p>
                    {probe && <p className='dtrader-tab__failed-reason'>{describeProbe(probe)}</p>}
                    <p className='dtrader-tab__failed-hint'>
                        <Localize i18n_default_text='Trying again automatically…' />
                    </p>
                    <div className='dtrader-tab__actions'>
                        <button type='button' className='dtrader-tab__retry' onClick={() => reload('Retry now')}>
                            <Localize i18n_default_text='Retry now' />
                        </button>
                        {/* DTrader on its own opens on the phone even when the frame doesn't (it logs in there itself). */}
                        <a className='dtrader-tab__open' href={url} target='_blank' rel='noopener noreferrer'>
                            <Localize i18n_default_text='Open in a new tab' />
                        </a>
                    </div>
                </div>
            )}
        </div>
    );
});

export default DTrader;
