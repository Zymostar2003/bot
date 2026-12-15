import { makeAutoObservable, runInAction } from 'mobx';
import { NETWORK_RESTORED_EVENT } from '@/utils/network-recovery';
import { PAGE_WAKE_EVENT } from '@/utils/page-lifecycle';
import {
    getOptionsAccounts,
    getSignedOutReason,
    hasOptionsAccessToken,
    onOptionsAuthChange,
    TAccountType,
    TOptionsAccount,
} from './options-auth';

const errorMessage = (error: unknown, fallback: string) =>
    (error as { message?: string })?.message || (error instanceof Error ? error.message : '') || fallback;

/** Retries of a failed accounts request: from RETRY_MIN_MS, doubling, at most RETRY_MAX_MS apart. */
export const RETRY_MIN_MS = 2000;
export const RETRY_MAX_MS = 30_000;

// The Deriv options accounts of the signed-in user: the header's account badge, the bot's trading socket
// (app/options-bridge.ts) and the DTrader tab all read the selected one from here.
// Every new session starts on demo; Real is used only once picked in the header's account menu.
class OptionsAccountStore {
    account_type: TAccountType = 'demo';
    has_token = hasOptionsAccessToken();
    accounts: TOptionsAccount[] = [];
    accounts_error = '';
    is_loading_accounts = false;
    signed_out_reason = getSignedOutReason();
    private retry_timer: ReturnType<typeof setTimeout> | null = null;
    private retry_delay = RETRY_MIN_MS;

    constructor() {
        makeAutoObservable<OptionsAccountStore, 'retry_timer' | 'retry_delay'>(this, {
            retry_timer: false,
            retry_delay: false,
        });
        // A request that failed while the network was settling (Wi-Fi back on, the page just refreshed) would
        // otherwise leave the page with no account until the user refreshed it again: try again as soon as the
        // connection is back, and on a timer meanwhile (scheduleRetry).
        if (typeof window !== 'undefined') {
            const retryNow = () => this.retryIfMissing();
            window.addEventListener('online', retryNow);
            window.addEventListener(NETWORK_RESTORED_EVENT, retryNow);
            window.addEventListener(PAGE_WAKE_EVENT, retryNow);
        }
        onOptionsAuthChange(() => {
            runInAction(() => {
                this.has_token = hasOptionsAccessToken();
                this.signed_out_reason = getSignedOutReason();
                if (!this.has_token) {
                    this.accounts = [];
                    this.accounts_error = '';
                    this.cancelRetry();
                }
                this.account_type = 'demo';
            });
            if (this.has_token) this.loadAccounts();
        });
        // The token can arrive before this store exists (the OAuth callback runs first).
        if (this.has_token) this.loadAccounts();
    }

    get account() {
        return this.accounts.find(item => item.account_type === this.account_type && item.status === 'active') ?? null;
    }

    setAccountType = (account_type: TAccountType) => {
        this.account_type = account_type;
    };

    // A balance pushed by a trading socket (the bot's or DTrader's), so the header stays current.
    setAccountBalance = (account_id: string, balance: number) => {
        const item = this.accounts.find(a => a.account_id === account_id);
        if (item && Number.isFinite(balance)) item.balance = balance;
    };

    loadAccounts = async () => {
        this.is_loading_accounts = true;
        this.cancelRetry();
        try {
            const accounts = await getOptionsAccounts();
            runInAction(() => {
                this.accounts = accounts ?? [];
                this.accounts_error = '';
            });
            this.retry_delay = RETRY_MIN_MS;
        } catch (e) {
            runInAction(() => (this.accounts_error = errorMessage(e, 'Could not load your trading accounts.')));
            // A rejected login (401) drops the token: nothing to retry then.
            if (this.has_token) this.scheduleRetry();
        } finally {
            runInAction(() => (this.is_loading_accounts = false));
        }
    };

    /** Loads the accounts now if the last attempt failed and none are loaded (e.g. the network just came back). */
    retryIfMissing = () => {
        if (!this.has_token || this.is_loading_accounts || (this.accounts.length && !this.accounts_error)) return;
        this.retry_delay = RETRY_MIN_MS;
        this.loadAccounts();
    };

    private scheduleRetry() {
        this.cancelRetry();
        const delay = this.retry_delay;
        this.retry_delay = Math.min(this.retry_delay * 2, RETRY_MAX_MS);
        this.retry_timer = setTimeout(() => {
            this.retry_timer = null;
            if (this.has_token) this.loadAccounts();
        }, delay);
    }

    private cancelRetry() {
        if (this.retry_timer) clearTimeout(this.retry_timer);
        this.retry_timer = null;
    }
}

export const options_account_store = new OptionsAccountStore();
