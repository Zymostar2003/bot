import Cookies from 'js-cookie';
import { Subject, Subscription } from 'rxjs';
import CommonStore from '@/stores/common-store';
import { TAuthData } from '@/types/api-types';
import { clearAuthData } from '@/utils/auth-utils';
import { connectionLog } from '@/utils/connection-log';
import { isSocketDown, LivenessMonitor, ReconnectScheduler, sendPing, WS_OPEN } from '@/utils/connection-recovery';
import { debugLog, isDebugMode } from '@/utils/debug-console';
import { PAGE_WAKE_EVENT, WAKE_PONG_TIMEOUT_MS } from '@/utils/page-lifecycle';
import { observer as globalObserver } from '../../utils/observer';
import { doUntilDone, socket_state } from '../tradeEngine/utils/helpers';
import {
    CONNECTION_STATUS,
    setAccountList,
    setAuthData,
    setConnectionStatus,
    setIsAuthorized,
    setIsAuthorizing,
} from './observables/connection-status-stream';
import ApiHelpers from './api-helpers';
import { DISCONNECT_ERROR, generateDerivApiInstance, V2GetActiveClientId, V2GetActiveToken } from './appId';
import chart_api from './chart-api';
import { getOptionsSession, optionsBotToken, TOptionsSession } from './options-session';

export const API_RESUBSCRIBED_EVENT = 'api.resubscribed';

type CurrentSubscription = {
    id: string;
    unsubscribe: () => void;
};

type SubscriptionPromise = Promise<{
    subscription: CurrentSubscription;
}>;

type TApiBaseApi = {
    connection: {
        readyState: keyof typeof socket_state;
        addEventListener: (event: string, callback: (event: Event) => void) => void;
        removeEventListener: (event: string, callback: (event: Event) => void) => void;
    };
    send: (data: unknown) => void;
    disconnect: () => void;
    authorize: (token: string) => Promise<{ authorize: TAuthData; error: unknown }>;
    getSelfExclusion: () => Promise<unknown>;
    onMessage: () => {
        subscribe: (callback: (message: unknown) => void) => {
            unsubscribe: () => void;
        };
    };
} & ReturnType<typeof generateDerivApiInstance>;

// The sign-in requests behind a connection give up after 15 s; one still pending past this is stuck.
const OPTIONS_CONNECT_STALE_MS = 30000;

// Debug mode: an API error as one readable line (which request, which code, what message).
const logApiError = (event: MessageEvent) => {
    try {
        const data = JSON.parse(String(event.data));
        if (!data?.error) return;
        const request = Object.keys(data.echo_req ?? {}).find(key => !['req_id', 'passthrough'].includes(key));
        debugLog('api', `${request ?? data.msg_type} failed: ${data.error.code} - ${data.error.message}`);
    } catch {
        /* not JSON */
    }
};

class APIBase {
    api: TApiBaseApi | null = null;
    token: string = '';
    account_id: string = '';
    pip_sizes = {};
    account_info = {};
    is_running = false;
    subscriptions: CurrentSubscription[] = [];
    time_interval: ReturnType<typeof setInterval> | null = null;
    has_active_symbols = false;
    is_stopping = false;
    active_symbols = [];
    current_auth_subscriptions: SubscriptionPromise[] = [];
    is_authorized = false;
    active_symbols_promise: Promise<void> | null = null;
    common_store: CommonStore | undefined;
    landing_company: string | null = null;
    /** Account whose authenticated options socket `api` is, or '' for the public socket. */
    options_account_id = '';
    private options_connecting: Promise<void> | null = null;
    private options_connecting_since = 0;
    private options_listener: { unsubscribe: () => void } | null = null;
    // One message stream for the life of the page. `api` is replaced on every reconnect, and the app's listeners
    // (the bot's ticks, balance and contracts, the account checks, the app's message handlers) each subscribed once
    // to `api.onMessage()` of the instance that existed then: after a Wi-Fi drop they all kept listening to the dead
    // socket and never heard from the new one. Every instance's onMessage() now returns this stream, which the
    // current socket feeds.
    private readonly messages$ = new Subject<{ name: string; data: any }>();
    private message_feed: Subscription | null = null;
    private closed_at = 0;

    unsubscribeAllSubscriptions = () => {
        this.current_auth_subscriptions?.forEach(subscription_promise => {
            subscription_promise.then(({ subscription }) => {
                if (subscription?.id) {
                    this.api?.send({
                        forget: subscription.id,
                    });
                }
            });
        });
        this.current_auth_subscriptions = [];
    };

    // Retries with growing gaps (never in a tight loop), only while the current socket is down.
    reconnect_scheduler = new ReconnectScheduler(() => {
        if (this.isSocketDown()) this.init(true);
    });

    // Replaces a socket that stays "open" but stopped answering (common after Wi-Fi <-> data switches).
    liveness = new LivenessMonitor({
        ping: sendPing,
        onDead: (socket, reason) => {
            if (socket !== (this.api?.connection as unknown)) return;
            connectionLog('account', `main socket dead (${reason}): replacing it`);
            this.init(true);
        },
    });

    isSocketDown() {
        return isSocketDown(this.api?.connection as { readyState?: number } | undefined);
    }

    // Events from a socket that has already been replaced are ignored.
    isCurrentSocket(event?: Event) {
        return !event?.target || event.target === (this.api?.connection as unknown);
    }

    onsocketopen = (event?: Event) => {
        if (!this.isCurrentSocket(event)) return;
        this.reconnect_scheduler.reset();
        this.liveness.watch(this.api?.connection as unknown as WebSocket);
        if (this.closed_at) {
            connectionLog(
                'account',
                `main socket reconnected after ${((Date.now() - this.closed_at) / 1000).toFixed(1)}s`
            );
            this.closed_at = 0;
        }
        setConnectionStatus(CONNECTION_STATUS.OPENED);
    };

    onsocketclose = (event?: Event) => {
        if (!this.isCurrentSocket(event)) return;
        this.liveness.stop();
        if (!this.closed_at) {
            this.closed_at = Date.now();
            connectionLog('account', 'main socket closed: reconnecting');
        }
        setConnectionStatus(CONNECTION_STATUS.CLOSED);
        this.reconnect_scheduler.schedule();
    };

    private closeApi() {
        if (this.api?.connection) {
            ApiHelpers.disposeInstance();
            setConnectionStatus(CONNECTION_STATUS.CLOSED);
            this.api.disconnect();
            this.api.connection.removeEventListener('open', this.onsocketopen);
            this.api.connection.removeEventListener('close', this.onsocketclose);
        }
        this.options_listener?.unsubscribe();
        this.options_listener = null;
        this.message_feed?.unsubscribe();
        this.message_feed = null;
        this.liveness.stop();
    }

    private openApi(socket_url?: string) {
        const api = generateDerivApiInstance(socket_url) as TApiBaseApi;
        this.api = api;
        // Feed the page-long stream from this socket, and hand that stream to everyone who asks this instance.
        this.message_feed = api.onMessage().subscribe((message: unknown) => this.messages$.next(message as any));
        api.onMessage = () => this.messages$.asObservable() as unknown as ReturnType<TApiBaseApi['onMessage']>;
        api.connection.addEventListener('open', this.onsocketopen);
        api.connection.addEventListener('close', this.onsocketclose);
        // Watched while connecting too: a socket stuck connecting after a Wi-Fi drop is replaced (see LivenessMonitor).
        this.liveness.watch(api.connection as unknown as WebSocket);
        if (isDebugMode()) api.connection.addEventListener('message', logApiError);
    }

    async init(force_create_connection = false) {
        // Signed in with the new Deriv login (and not the legacy one): trade on that account's own socket.
        const session = V2GetActiveToken() ? null : getOptionsSession();
        if (session) return this.initOptionsSession(session, force_create_connection);

        this.toggleRunButton(true);

        if (this.api) {
            this.unsubscribeAllSubscriptions();
        }

        if (
            !this.api ||
            this.api?.connection.readyState !== WS_OPEN ||
            force_create_connection ||
            this.options_account_id
        ) {
            if (this.options_account_id) {
                // Leaving the new-login account (logged out): forget it.
                this.account_id = '';
                this.token = '';
                this.account_info = {};
                this.is_authorized = false;
                this.has_active_symbols = false;
            }
            this.closeApi();
            this.options_account_id = '';
            this.openApi();
        }

        if (!this.has_active_symbols && !V2GetActiveToken()) {
            this.active_symbols_promise = this.getActiveSymbols();
        }

        this.initEventListeners();

        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;

        if (V2GetActiveToken()) {
            setIsAuthorizing(true);
            await this.authorizeAndSubscribe();
        }

        chart_api.init(force_create_connection);
    }

    // One connection attempt per account at a time: the header, the bot store and reconnects can all ask at once.
    // An attempt still unfinished after OPTIONS_CONNECT_STALE_MS hung on a dead connection (Wi-Fi off and on): it
    // is not waited on again, or the account could never reconnect until the tab was closed.
    initOptionsSession(session: TOptionsSession, force_create_connection = false): Promise<void> {
        const is_fresh = Date.now() - this.options_connecting_since < OPTIONS_CONNECT_STALE_MS;
        if (this.options_connecting && this.account_id === session.account_id && is_fresh)
            return this.options_connecting;
        if (this.options_connecting && !is_fresh)
            debugLog('account', 'previous connection attempt is stuck: starting a new one');
        debugLog('account', 'connecting the logged-in account');
        this.options_connecting_since = Date.now();
        const attempt: Promise<void> = this.connectOptionsSession(session, force_create_connection).finally(() => {
            if (this.options_connecting === attempt) this.options_connecting = null;
        });
        this.options_connecting = attempt;
        return attempt;
    }

    private async connectOptionsSession(session: TOptionsSession, force_create_connection: boolean) {
        this.toggleRunButton(true);
        this.account_id = session.account_id;
        if (this.api) this.unsubscribeAllSubscriptions();

        const is_reusable =
            this.options_account_id === session.account_id &&
            this.api?.connection.readyState === 1 &&
            !force_create_connection;
        if (!is_reusable) {
            let socket_url: string;
            try {
                socket_url = await session.getSocketUrl();
            } catch (e) {
                // eslint-disable-next-line no-console
                console.error('Could not open the trading connection:', e);
                debugLog('account', 'sign-in request failed: retrying shortly on the public connection');
                // Keep market data on the public socket and try the account again shortly.
                this.closeApi();
                this.options_account_id = '';
                this.openApi();
                this.account_id = '';
                this.is_authorized = false;
                if (!this.has_active_symbols) this.active_symbols_promise = this.getActiveSymbols();
                this.reconnect_scheduler.schedule();
                return;
            }
            // The user switched account or logged out while the address was on its way.
            if (getOptionsSession()?.account_id !== session.account_id) return;
            this.closeApi();
            this.openApi(socket_url);
            this.options_account_id = session.account_id;
            this.options_listener =
                this.api?.onMessage().subscribe(({ data }: { data: Record<string, any> }) => {
                    if (data?.error) return;
                    if (data?.msg_type === 'balance' && Number.isFinite(Number(data.balance?.balance))) {
                        getOptionsSession()?.onBalance?.(Number(data.balance.balance));
                    } else if (data?.msg_type === 'transaction') {
                        getOptionsSession()?.onTransaction?.();
                    }
                }) ?? null;
        }

        this.initEventListeners();
        if (this.time_interval) clearInterval(this.time_interval);
        this.time_interval = null;

        // The socket is already signed in to the account (its address carries the one-time password), so there is
        // no authorize call: the account details come from the login.
        const account = {
            loginid: session.account_id,
            currency: session.currency,
            is_virtual: session.is_virtual ? 1 : 0,
            account_category: 'trading',
        };
        this.token = optionsBotToken(session.account_id);
        this.account_info = { ...account, balance: session.balance, account_list: [account] };
        this.is_authorized = true;
        this.has_active_symbols = false;
        this.active_symbols_promise = this.getActiveSymbols();
        // Streams the socket doesn't offer answer with an error; the bot doesn't depend on them.
        this.subscribe().catch(() => undefined);

        chart_api.init(force_create_connection);
    }

    getConnectionStatus() {
        if (this.api?.connection) {
            const ready_state = this.api.connection.readyState;
            return socket_state[ready_state as keyof typeof socket_state] || 'Unknown';
        }
        return 'Socket not initialized';
    }

    terminate() {
        // eslint-disable-next-line no-console
        if (this.api) this.api.disconnect();
    }

    initEventListeners() {
        if (window) {
            window.addEventListener('online', this.reconnectIfNotConnected);
            window.addEventListener('focus', this.reconnectIfNotConnected);
            document.addEventListener('visibilitychange', this.onVisibilityChange);
            window.addEventListener(PAGE_WAKE_EVENT, this.onPageWake);
        }
    }

    // The page runs again after Chrome paused it, restored it, or the phone switched networks: the socket may be
    // dead without any close event, so it must answer quickly or be replaced (see page-lifecycle.ts).
    onPageWake = () => {
        if (!this.api) return;
        if (this.isSocketDown()) {
            connectionLog('account', 'main socket is down after the page woke: reconnecting now');
            this.reconnect_scheduler.now();
        } else {
            this.liveness.probe(WAKE_PONG_TIMEOUT_MS);
        }
    };

    onVisibilityChange = () => {
        if (document.visibilityState === 'visible') this.reconnectIfNotConnected();
    };

    async createNewInstance(account_id: string) {
        if (this.account_id !== account_id) {
            await this.init();
        }
    }

    // Back online, page shown or focused: reconnect now if the socket is down, else check it still answers (a
    // socket still connecting from before the network came back is replaced by the probe).
    reconnectIfNotConnected = () => {
        if (!this.api) return;
        if (this.isSocketDown()) {
            connectionLog('account', 'main socket is down: reconnecting now');
            this.reconnect_scheduler.now();
        } else {
            this.liveness.probe();
        }
        chart_api.reconnectIfNotConnected();
    };

    async authorizeAndSubscribe() {
        const token = V2GetActiveToken();
        if (!token || !this.api) return;
        this.token = token;
        this.account_id = V2GetActiveClientId() ?? '';
        setIsAuthorizing(true);
        setIsAuthorized(false);

        try {
            const { authorize, error } = await this.api.authorize(this.token);
            if (error) {
                if (error.code === 'InvalidToken') {
                    const is_tmb_enabled = window.is_tmb_enabled === true;
                    if (Cookies.get('logged_state') === 'true' && !is_tmb_enabled) {
                        globalObserver.emit('InvalidToken', { error });
                    } else {
                        clearAuthData();
                    }
                } else {
                    console.error('Authorization error:', error);
                    // The public endpoint can't authorize (UnknownMethod); still load market data for the session.
                    if (!this.has_active_symbols) this.active_symbols_promise = this.getActiveSymbols();
                }
                setIsAuthorizing(false);
                return error;
            }

            this.account_info = authorize;
            setAccountList(authorize?.account_list || []);
            setAuthData(authorize);
            setIsAuthorized(true);
            this.is_authorized = true;
            localStorage.setItem('client_account_details', JSON.stringify(authorize?.account_list));
            localStorage.setItem('client.country', authorize?.country);
            this.toggleRunButton(false);
            this.has_active_symbols = false;
            this.active_symbols_promise = this.getActiveSymbols().then(() => {
                // After getting active symbols, refresh them in the ApiHelpers instance too
                // Use type casting to fix TypeScript errors
                const apiHelpers = ApiHelpers.instance as any;
                if (apiHelpers?.active_symbols) {
                    apiHelpers.active_symbols.retrieveActiveSymbols(true).catch((error: Error) => {
                        console.error('[API] Failed to retrieve active symbols:', error);
                    });
                }
            });
            this.subscribe();
            // this.getSelfExclusion(); commented this so we dont call it from two places
        } catch (e) {
            const code = (e as { error?: { code?: string } })?.error?.code;
            if (code === DISCONNECT_ERROR) {
                // The socket dropped during sign-in: not a bad login. The reconnect signs in again.
                connectionLog('account', 'connection dropped while signing in: will sign in again on reconnect');
                this.is_authorized = false;
                setIsAuthorized(false);
                return;
            }
            console.error('Authorization failed:', e);
            this.is_authorized = false;
            clearAuthData();
            setIsAuthorized(false);
            if (!this.has_active_symbols) this.active_symbols_promise = this.getActiveSymbols();
            globalObserver.emit('Error', e);
        } finally {
            setIsAuthorizing(false);
        }
    }

    async getSelfExclusion() {
        if (!this.api || !this.is_authorized) return;
        await this.api.getSelfExclusion();
        // TODO: fix self exclusion
    }

    async subscribe() {
        const subscribeToStream = (streamName: string) => {
            return doUntilDone(
                () => {
                    const subscription = this.api?.send({
                        [streamName]: 1,
                        subscribe: 1,
                        ...(streamName === 'balance' ? { account: 'all' } : {}),
                    });
                    if (subscription) {
                        this.current_auth_subscriptions.push(subscription);
                    }
                    return subscription;
                },
                [],
                this
            );
        };

        const streamsToSubscribe = ['balance', 'transaction', 'proposal_open_contract'];

        // The account's streams are (re)started after every sign-in, a reconnect included: a running bot asks for
        // what it missed meanwhile (see OpenContract.recoverOpenContract).
        globalObserver.emit(API_RESUBSCRIBED_EVENT);
        await Promise.all(streamsToSubscribe.map(subscribeToStream));
    }

    getActiveSymbols = async () => {
        await doUntilDone(() => this.api?.send({ active_symbols: 'brief' }), [], this).then(
            ({ active_symbols = [], error = {} }) => {
                const pip_sizes = {};
                if (active_symbols.length) this.has_active_symbols = true;
                active_symbols.forEach(({ symbol, pip }: { symbol: string; pip: string }) => {
                    (pip_sizes as Record<string, number>)[symbol] = +(+pip).toExponential().substring(3);
                });
                this.pip_sizes = pip_sizes as Record<string, number>;
                this.toggleRunButton(false);
                this.active_symbols = active_symbols;
                return active_symbols || error;
            }
        );
    };

    toggleRunButton = (toggle: boolean) => {
        const run_button = document.querySelector('#db-animation__run-button');
        if (!run_button) return;
        (run_button as HTMLButtonElement).disabled = toggle;
    };

    setIsRunning(toggle = false) {
        this.is_running = toggle;
    }

    pushSubscription(subscription: CurrentSubscription) {
        this.subscriptions.push(subscription);
    }

    clearSubscriptions() {
        this.subscriptions.forEach(s => s.unsubscribe());
        this.subscriptions = [];

        // Resetting timeout resolvers
        const global_timeouts = globalObserver.getState('global_timeouts') ?? [];

        global_timeouts.forEach((_: unknown, i: number) => {
            clearTimeout(i);
        });
    }
}

export const api_base = new APIBase();
