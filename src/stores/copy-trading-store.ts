import { action, computed, makeObservable, observable, runInAction } from 'mobx';
import { toast } from 'react-toastify';
import { api_base } from '@/external/bot-skeleton';
import {
    buildCopyStartRequest,
    COPY_TOKEN_NAME,
    getApiErrorMessage,
    isLoginId,
    isReadOnlyToken,
    isUnsupportedCallError,
    TCopyTradingStatus,
} from '@/utils/copy-trading';
import {
    APITokenResponse,
    CopyTradingListResponse,
    CopyTradingStartResponse,
    CopyTradingStatisticsResponse,
    CopyTradingStopResponse,
} from '@deriv/api-types';
import RootStore from './root-store';

type TActiveTrader = NonNullable<CopyTradingListResponse['copytrading_list']>['traders'][number];
type TActiveCopier = NonNullable<CopyTradingListResponse['copytrading_list']>['copiers'][number];
type TStats = NonNullable<CopyTradingStatisticsResponse['copytrading_statistics']>;
type TApiToken = NonNullable<NonNullable<APITokenResponse['api_token']>['tokens']>[number];

// copytrading_list has no start date for the traders you copy, so the date this app started each copy is kept locally.
const SINCE_STORAGE_KEY = 'dbot_copy_trading_since_v1';

function loadSinceMap(): Record<string, number> {
    try {
        const raw = localStorage.getItem(SINCE_STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function saveSinceMap(map: Record<string, number>) {
    try {
        localStorage.setItem(SINCE_STORAGE_KEY, JSON.stringify(map));
    } catch {
        // localStorage unavailable: the "since" date just won't survive a reload.
    }
}

const send = <T>(request: Record<string, unknown>): Promise<T> => api_base.api.send(request);

export const NOT_OFFERED_MESSAGE = "Deriv doesn't offer this on your login's connection yet.";

// Copy Trading on Deriv's copy trading API (see src/utils/copy-trading.ts for how it works).
// Nothing is requested until the page reports an authorized account connection (status 'ready'), so a logged-out
// visitor or a connection without account access sees an explanation instead of failed requests.
export default class CopyTradingStore {
    root_store: RootStore;

    status: TCopyTradingStatus = 'logged_out';
    load_error: string | null = null;
    /** Calls the account's connection answered as unknown: Deriv doesn't offer them there. */
    unsupported_calls: string[] = [];

    // ── Leader ──
    allow_copiers: boolean | null = null; // null = not loaded yet
    is_loading_settings = false;
    is_saving_allow_copiers = false;
    read_tokens: TApiToken[] = [];
    is_loading_tokens = false;
    is_creating_token = false;
    copiers: TActiveCopier[] = [];

    // ── Copier ──
    trader_token = '';
    min_stake = '';
    max_stake = '';
    form_error: string | null = null;
    traders: TActiveTrader[] = [];
    is_loading_list = false;

    trader_id = '';
    stats: TStats | null = null;
    stats_error: string | null = null;
    is_loading_stats = false;

    is_starting = false;
    is_stopping_token: string | null = null;

    // copy_start lets another account's trades be placed on this one, so it always goes through a confirm step.
    is_confirm_open = false;
    pending_request: ReturnType<typeof buildCopyStartRequest> | null = null;

    since_map: Record<string, number> = loadSinceMap();

    constructor(root_store: RootStore) {
        makeObservable(this, {
            status: observable,
            load_error: observable,
            unsupported_calls: observable,
            allow_copiers: observable,
            is_loading_settings: observable,
            is_saving_allow_copiers: observable,
            read_tokens: observable,
            is_loading_tokens: observable,
            is_creating_token: observable,
            copiers: observable,
            trader_token: observable,
            min_stake: observable,
            max_stake: observable,
            form_error: observable,
            traders: observable,
            is_loading_list: observable,
            trader_id: observable,
            stats: observable,
            stats_error: observable,
            is_loading_stats: observable,
            is_starting: observable,
            is_stopping_token: observable,
            is_confirm_open: observable,
            pending_request: observable,
            since_map: observable,
            is_ready: computed,
            is_not_offered: computed,
            is_real_account: computed,
            is_refreshing: computed,
            share_token: computed,
            setStatus: action.bound,
            reset: action.bound,
            init: action.bound,
            fetchSettings: action.bound,
            setAllowCopiers: action.bound,
            fetchTokens: action.bound,
            createReadToken: action.bound,
            fetchList: action.bound,
            setTraderToken: action.bound,
            setMinStake: action.bound,
            setMaxStake: action.bound,
            setTraderId: action.bound,
            previewStats: action.bound,
            requestStartCopy: action.bound,
            cancelStartCopy: action.bound,
            confirmStartCopy: action.bound,
            stopCopy: action.bound,
        });
        this.root_store = root_store;
    }

    get is_ready(): boolean {
        return this.status === 'ready';
    }

    // copytrading_list backs both sides (who copies you, who you copy): without it there is no copy trading here.
    get is_not_offered(): boolean {
        return this.unsupported_calls.includes('copytrading_list');
    }

    isOffered = (call: string) => !this.unsupported_calls.includes(call);

    // Notes a call the connection doesn't offer, so the page can say so instead of showing a raw error.
    private noteUnsupported(call: string, error: unknown): boolean {
        if (!isUnsupportedCallError(error)) return false;
        runInAction(() => {
            if (!this.unsupported_calls.includes(call)) this.unsupported_calls = [...this.unsupported_calls, call];
        });
        return true;
    }

    private actionError(call: string, error: unknown, fallback: string) {
        toast.error(this.noteUnsupported(call, error) ? NOT_OFFERED_MESSAGE : getApiErrorMessage(error, fallback));
    }

    // allow_copiers only applies to real-money accounts.
    get is_real_account(): boolean {
        return !this.root_store.client.is_virtual;
    }

    get is_refreshing(): boolean {
        return this.is_loading_settings || this.is_loading_tokens || this.is_loading_list;
    }

    // The read-only token a leader shares. Never the login token, which gives full control of the account.
    get share_token(): string | null {
        return this.read_tokens[0]?.token ?? null;
    }

    setStatus = (status: TCopyTradingStatus) => {
        if (status === this.status) return;
        this.status = status;
        if (status === 'ready') this.init();
        else this.reset();
    };

    reset = () => {
        this.load_error = null;
        this.unsupported_calls = [];
        this.allow_copiers = null;
        this.read_tokens = [];
        this.copiers = [];
        this.traders = [];
        this.stats = null;
        this.stats_error = null;
        this.form_error = null;
        this.is_confirm_open = false;
        this.pending_request = null;
    };

    init = () => {
        if (!this.is_ready) return;
        this.load_error = null;
        // Asked again on every refresh: Deriv may have turned a call on since.
        this.unsupported_calls = [];
        this.fetchSettings();
        this.fetchTokens();
        this.fetchList();
    };

    private setLoadError(message: string) {
        runInAction(() => {
            this.load_error = this.load_error ?? message;
        });
    }

    fetchSettings = async () => {
        this.is_loading_settings = true;
        try {
            const response = await send<{ get_settings?: { allow_copiers?: 0 | 1 } }>({ get_settings: 1 });
            runInAction(() => {
                this.allow_copiers = !!response?.get_settings?.allow_copiers;
            });
        } catch (error) {
            if (!this.noteUnsupported('get_settings', error))
                this.setLoadError(getApiErrorMessage(error, 'Could not load your copy trading settings.'));
        } finally {
            runInAction(() => {
                this.is_loading_settings = false;
            });
        }
    };

    setAllowCopiers = async (value: boolean) => {
        if (!this.is_ready || !this.is_real_account) return;
        this.is_saving_allow_copiers = true;
        try {
            await send({ set_settings: 1, allow_copiers: value ? 1 : 0 });
            runInAction(() => {
                this.allow_copiers = value;
            });
            toast.success(value ? 'Others can now copy your trades.' : 'Others can no longer copy your trades.');
        } catch (error) {
            this.actionError('set_settings', error, 'Could not update your copy trading settings.');
        } finally {
            runInAction(() => {
                this.is_saving_allow_copiers = false;
            });
        }
    };

    fetchTokens = async () => {
        this.is_loading_tokens = true;
        try {
            const response = await send<APITokenResponse>({ api_token: 1 });
            runInAction(() => {
                this.read_tokens = (response?.api_token?.tokens ?? []).filter(isReadOnlyToken);
            });
        } catch (error) {
            if (!this.noteUnsupported('api_token', error))
                this.setLoadError(getApiErrorMessage(error, 'Could not load your API tokens.'));
        } finally {
            runInAction(() => {
                this.is_loading_tokens = false;
            });
        }
    };

    createReadToken = async () => {
        if (!this.is_ready) return;
        this.is_creating_token = true;
        try {
            const response = await send<APITokenResponse>({
                api_token: 1,
                new_token: COPY_TOKEN_NAME,
                new_token_scopes: ['read'],
            });
            runInAction(() => {
                this.read_tokens = (response?.api_token?.tokens ?? []).filter(isReadOnlyToken);
            });
            toast.success('Read-only token created. Share it only with people you trust.');
        } catch (error) {
            this.actionError('api_token', error, 'Could not create a read-only token.');
        } finally {
            runInAction(() => {
                this.is_creating_token = false;
            });
        }
    };

    fetchList = async () => {
        this.is_loading_list = true;
        try {
            const response = await send<CopyTradingListResponse>({ copytrading_list: 1 });
            runInAction(() => {
                this.copiers = response?.copytrading_list?.copiers ?? [];
                this.traders = response?.copytrading_list?.traders ?? [];
            });
        } catch (error) {
            if (!this.noteUnsupported('copytrading_list', error))
                this.setLoadError(getApiErrorMessage(error, 'Could not load who you copy and who copies you.'));
        } finally {
            runInAction(() => {
                this.is_loading_list = false;
            });
        }
    };

    setTraderToken = (value: string) => {
        this.trader_token = value;
        this.form_error = null;
    };

    setMinStake = (value: string) => {
        this.min_stake = value;
        this.form_error = null;
    };

    setMaxStake = (value: string) => {
        this.max_stake = value;
        this.form_error = null;
    };

    setTraderId = (value: string) => {
        this.trader_id = value.toUpperCase();
        this.stats = null;
        this.stats_error = null;
    };

    // copytrading_statistics takes the trader's login ID; it works once that trader has allowed copiers.
    previewStats = async () => {
        const trader_id = this.trader_id.trim();
        if (!this.is_ready || !trader_id) return;
        if (!isLoginId(trader_id)) {
            this.stats_error = 'Enter a Deriv login ID, such as CR1234567.';
            return;
        }
        this.is_loading_stats = true;
        this.stats = null;
        this.stats_error = null;
        try {
            const response = await send<CopyTradingStatisticsResponse>({ copytrading_statistics: 1, trader_id });
            runInAction(() => {
                this.stats = response?.copytrading_statistics ?? null;
            });
        } catch (error) {
            const message = this.noteUnsupported('copytrading_statistics', error)
                ? NOT_OFFERED_MESSAGE
                : getApiErrorMessage(error, 'Could not load stats for this trader.');
            runInAction(() => {
                this.stats_error = message;
            });
        } finally {
            runInAction(() => {
                this.is_loading_stats = false;
            });
        }
    };

    requestStartCopy = () => {
        if (!this.is_ready) return;
        const result = buildCopyStartRequest(this.trader_token, {
            min_stake: this.min_stake,
            max_stake: this.max_stake,
        });
        if ('error' in result) {
            this.form_error = result.error;
            return;
        }
        this.form_error = null;
        this.pending_request = result;
        this.is_confirm_open = true;
    };

    cancelStartCopy = () => {
        this.is_confirm_open = false;
        this.pending_request = null;
    };

    confirmStartCopy = async () => {
        const pending = this.pending_request;
        this.is_confirm_open = false;
        this.pending_request = null;
        if (!pending || !('request' in pending)) return;
        const { request } = pending;
        const token = request.copy_start;

        this.is_starting = true;
        try {
            const response = await send<CopyTradingStartResponse>({ ...request });
            if (response?.copy_start) {
                runInAction(() => {
                    this.since_map = { ...this.since_map, [token]: Date.now() };
                    this.trader_token = '';
                });
                saveSinceMap(this.since_map);
                toast.success('Now copying this trader.');
                await this.fetchList();
            }
        } catch (error) {
            this.actionError('copy_start', error, 'Could not start copying this trader.');
        } finally {
            runInAction(() => {
                this.is_starting = false;
            });
        }
    };

    stopCopy = async (token: string) => {
        if (!this.is_ready) return;
        this.is_stopping_token = token;
        try {
            const response = await send<CopyTradingStopResponse>({ copy_stop: token });
            if (response?.copy_stop) {
                const next_since = { ...this.since_map };
                delete next_since[token];
                runInAction(() => {
                    this.since_map = next_since;
                });
                saveSinceMap(next_since);
                toast.success('Stopped copying this trader.');
                await this.fetchList();
            }
        } catch (error) {
            this.actionError('copy_stop', error, 'Could not stop copying this trader.');
        } finally {
            runInAction(() => {
                this.is_stopping_token = null;
            });
        }
    };
}
