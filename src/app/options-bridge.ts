import { reaction } from 'mobx';
import { api_base } from '@/external/bot-skeleton';
import { V2GetActiveToken } from '@/external/bot-skeleton/services/api/appId';
import { getOptionsSession, setOptionsSession } from '@/external/bot-skeleton/services/api/options-session';
import type ClientStore from '@/stores/client-store';
import type { TAuthData, TLandingCompany } from '@/types/api-types';
import { options_account_store } from '@/utils/options-trading/account-store';
import { getTradingSocketUrl } from '@/utils/options-trading/options-auth';

// Connects Bot Builder to the new Deriv login (the one in the header): the account picked there (Demo or Real)
// becomes the bot's account. Its trades go over that account's authenticated options socket (see api_base), and
// the client store reports it as logged in, so Run works without the legacy login.
//
// The legacy login, when present, keeps priority and this bridge stays out of the way.

const BALANCE_REFRESH_MS = 1500;
let is_started = false;
let refresh_timer: ReturnType<typeof setTimeout> | null = null;

// The header's balance comes from the accounts list; refresh it shortly after a buy or sell, in case the socket
// doesn't push balance updates.
const refreshBalanceSoon = () => {
    if (refresh_timer) clearTimeout(refresh_timer);
    refresh_timer = setTimeout(() => {
        refresh_timer = null;
        if (options_account_store.has_token) options_account_store.loadAccounts();
    }, BALANCE_REFRESH_MS);
};

const selectedAccount = () => (options_account_store.has_token ? options_account_store.account : null);

export const startOptionsBridge = (client: ClientStore) => {
    if (is_started) return;
    is_started = true;

    const apply = () => {
        if (V2GetActiveToken()) return;
        const account = selectedAccount();
        if (account) {
            const { account_id, currency } = account;
            const is_virtual = account.account_type === 'demo';
            setOptionsSession({
                account_id,
                currency,
                is_virtual,
                balance: Number(account.balance) || 0,
                getSocketUrl: () => getTradingSocketUrl(account),
                onBalance: balance => {
                    options_account_store.setAccountBalance(account_id, balance);
                    if (client.loginid === account_id) client.setBalance(balance.toFixed(2));
                },
                onTransaction: refreshBalanceSoon,
            });
            client.setAccountList([
                { loginid: account_id, currency, is_virtual: is_virtual ? 1 : 0, account_category: 'trading' },
            ] as TAuthData['account_list']);
            client.setCurrency(currency);
            client.setBalance((Number(account.balance) || 0).toFixed(2));
            client.setLoginId(account_id);
            // The page waits for the legacy login's landing-company lookup before it shows a logged-in user; the
            // new login has no such step (the account comes ready from Deriv's options API).
            if (!client.is_landing_company_loaded) client.setLandingCompany({} as TLandingCompany);
            client.setIsLoggedIn(true);
            api_base.createNewInstance(account_id);
        } else if (getOptionsSession()) {
            // Logged out, or the token expired.
            setOptionsSession(null);
            client.setIsLoggedIn(false);
            client.setLoginId('');
            client.setAccountList([]);
            client.setBalance('0');
            api_base.createNewInstance('');
        }
    };

    // Re-applied when the account, its currency or the login changes; not on every balance change.
    reaction(
        () => {
            const account = selectedAccount();
            return account ? `${account.account_id}|${account.currency}|${account.account_type}` : '';
        },
        apply,
        { fireImmediately: true }
    );
    // Balance shown to the bot (and its Balance block) follows the header's.
    reaction(
        () => selectedAccount()?.balance,
        balance => {
            const account = selectedAccount();
            if (
                account &&
                getOptionsSession()?.account_id === account.account_id &&
                client.loginid === account.account_id
            )
                client.setBalance((Number(balance) || 0).toFixed(2));
        }
    );
};
