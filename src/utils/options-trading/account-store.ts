import { makeAutoObservable, runInAction } from 'mobx';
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

    constructor() {
        makeAutoObservable(this);
        onOptionsAuthChange(() => {
            runInAction(() => {
                this.has_token = hasOptionsAccessToken();
                this.signed_out_reason = getSignedOutReason();
                if (!this.has_token) {
                    this.accounts = [];
                    this.accounts_error = '';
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
        try {
            const accounts = await getOptionsAccounts();
            runInAction(() => {
                this.accounts = accounts ?? [];
                this.accounts_error = '';
            });
        } catch (e) {
            runInAction(() => (this.accounts_error = errorMessage(e, 'Could not load your trading accounts.')));
        } finally {
            runInAction(() => (this.is_loading_accounts = false));
        }
    };
}

export const options_account_store = new OptionsAccountStore();
