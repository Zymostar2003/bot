import { makeAutoObservable, runInAction } from 'mobx';
import { TProposalParams, TTradeType } from './contract-config';
import {
    getOptionsAccounts,
    getSignedOutReason,
    getTradingSocketUrl,
    hasOptionsAccessToken,
    onOptionsAuthChange,
    TAccountType,
    TOptionsAccount,
} from './options-auth';
import TradingSocket, { getErrorMessage } from './trading-socket';

export type TTradeStatus = 'idle' | 'buying';

// One tracked contract, kept fresh from proposal_open_contract (ported from DTrader's portfolio store).
export type TPosition = {
    contract_id: number;
    contract_type: string;
    shortcode: string;
    underlying_symbol: string;
    display_name: string;
    currency: string;
    buy_price: number;
    payout: number;
    profit: number;
    bid_price?: number;
    is_valid_to_sell: boolean;
    is_sold: boolean;
    status: string;
    purchase_time: number;
    date_expiry?: number;
    sell_time?: number;
    tick_count?: number;
    ticks_passed?: number;
    is_sell_requested?: boolean;
};

export type TClosedPosition = {
    contract_id: number;
    contract_type: string;
    shortcode: string;
    underlying_symbol: string;
    display_name: string;
    currency: string;
    buy_price: number;
    sell_price: number;
    profit: number;
    purchase_time: number;
    sell_time: number;
};

export type TPoc = {
    contract_id?: number;
    contract_type?: string;
    shortcode?: string;
    underlying?: string;
    underlying_symbol?: string;
    display_name?: string;
    currency?: string;
    buy_price?: number | string;
    payout?: number | string;
    profit?: number | string;
    bid_price?: number | string;
    sell_price?: number | string;
    is_sold?: number | boolean;
    is_valid_to_sell?: number | boolean;
    status?: string;
    purchase_time?: number;
    date_start?: number;
    date_expiry?: number;
    sell_time?: number;
    tick_count?: number;
    tick_stream?: unknown[];
};

type TPortfolioContract = { contract_id: number };
export type TProfitTableRow = {
    contract_id: number;
    contract_type?: string;
    shortcode?: string;
    underlying_symbol?: string;
    display_name?: string;
    buy_price: number | string;
    sell_price: number | string;
    profit_loss?: number | string;
    purchase_time: number;
    sell_time: number;
};

type TBuyResponse = { buy?: { contract_id: number; buy_price: number; payout: number; shortcode?: string } };
type TTransactionMessage = { transaction?: { action?: string; contract_id?: number } };

const toNumber = (value: unknown, fallback = 0) => {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(String(value).replace(/,/g, ''));
    return Number.isFinite(n) ? n : fallback;
};

export const toPosition = (poc: TPoc, previous?: TPosition): TPosition => ({
    contract_id: Number(poc.contract_id ?? previous?.contract_id),
    contract_type: poc.contract_type ?? previous?.contract_type ?? '',
    shortcode: poc.shortcode ?? previous?.shortcode ?? '',
    underlying_symbol: poc.underlying_symbol ?? poc.underlying ?? previous?.underlying_symbol ?? '',
    display_name: poc.display_name ?? previous?.display_name ?? '',
    currency: poc.currency ?? previous?.currency ?? '',
    buy_price: toNumber(poc.buy_price, previous?.buy_price),
    payout: toNumber(poc.payout, previous?.payout),
    profit: toNumber(poc.profit, previous?.profit),
    bid_price: poc.bid_price !== undefined ? toNumber(poc.bid_price) : previous?.bid_price,
    is_valid_to_sell: !!poc.is_valid_to_sell,
    is_sold: !!poc.is_sold,
    status: poc.status ?? previous?.status ?? 'open',
    purchase_time: poc.purchase_time ?? poc.date_start ?? previous?.purchase_time ?? Math.floor(Date.now() / 1000),
    date_expiry: poc.date_expiry ?? previous?.date_expiry,
    sell_time: poc.sell_time ?? previous?.sell_time,
    tick_count: poc.tick_count ?? previous?.tick_count,
    ticks_passed: poc.tick_stream ? poc.tick_stream.length : previous?.ticks_passed,
    is_sell_requested: previous?.is_sell_requested,
});

export const toClosedPosition = (row: TProfitTableRow, currency: string): TClosedPosition => {
    const buy_price = toNumber(row.buy_price);
    const sell_price = toNumber(row.sell_price);
    return {
        contract_id: row.contract_id,
        contract_type: row.contract_type ?? '',
        shortcode: row.shortcode ?? '',
        underlying_symbol: row.underlying_symbol ?? '',
        display_name: row.display_name ?? '',
        currency,
        buy_price,
        sell_price,
        profit: row.profit_loss !== undefined ? toNumber(row.profit_loss) : sell_price - buy_price,
        purchase_time: row.purchase_time,
        sell_time: row.sell_time,
    };
};

// How long a settled card stays in Open so its result is seen.
const SETTLED_CARD_MS = 4000;

// Manual Trader state, kept outside React so open contracts survive tab switches.
// Safety rules enforced here (the UI also disables the controls):
// - demo by default; a real-account trade needs an explicit confirmation once per session
// - no second buy while one is in flight
// - nothing is ever bought without a user click
// Purchase tracking follows DTrader's portfolio store: open contracts from `portfolio`, live updates from
// `proposal_open_contract`, buys made elsewhere (e.g. on Deriv) from the `transaction` stream, closed
// contracts from `profit_table`.
class ManualTraderStore {
    account_type: TAccountType = 'demo';
    is_real_confirmed = false;
    has_token = hasOptionsAccessToken();
    accounts: TOptionsAccount[] = [];
    accounts_error = '';
    is_loading_accounts = false;
    signed_out_reason = getSignedOutReason();

    status: TTradeStatus = 'idle';
    positions: TPosition[] = [];
    closed: TClosedPosition[] = [];
    is_loading_closed = false;
    closed_error = '';
    is_tracking = false;
    tracking_error = '';
    message = '';
    message_kind: 'info' | 'win' | 'loss' | 'error' = 'info';

    // Set by the Analysis Tool's Even/Odd buttons; consumed once by the Manual Trader form.
    prefill: { symbol: string; trade_type: TTradeType } | null = null;

    private socket: TradingSocket | null = null;
    private socket_account_id = '';
    private connecting: Promise<TradingSocket> | null = null;
    private subscribed = new Set<number>();

    constructor() {
        makeAutoObservable<ManualTraderStore, 'socket' | 'connecting' | 'subscribed' | 'socket_account_id'>(this, {
            socket: false,
            connecting: false,
            subscribed: false,
            socket_account_id: false,
        });
        onOptionsAuthChange(() => {
            runInAction(() => {
                this.has_token = hasOptionsAccessToken();
                this.signed_out_reason = getSignedOutReason();
                if (!this.has_token) {
                    this.accounts = [];
                    this.accounts_error = '';
                    this.stopTracking();
                    this.positions = [];
                    this.closed = [];
                }
                // Every new session starts on demo; real needs its confirmation again.
                if (!this.is_busy) this.account_type = 'demo';
                this.is_real_confirmed = false;
            });
            if (this.has_token) this.loadAccounts();
        });
        // The token can arrive before this store exists (the OAuth callback runs before the tab loads).
        if (this.has_token) this.loadAccounts();
    }

    get account() {
        return this.accounts.find(item => item.account_type === this.account_type && item.status === 'active') ?? null;
    }

    get is_busy() {
        return this.status === 'buying';
    }

    get open_positions() {
        return this.positions.filter(p => !p.is_sold);
    }

    get open_profit() {
        return this.open_positions.reduce((sum, p) => sum + p.profit, 0);
    }

    get needs_real_confirmation() {
        return this.account_type === 'real' && !this.is_real_confirmed;
    }

    setAccountType = (account_type: TAccountType) => {
        if (this.is_busy || account_type === this.account_type) return;
        this.account_type = account_type;
        // Positions belong to one account: track the newly selected one.
        this.stopTracking();
        this.positions = [];
        this.closed = [];
        this.message = '';
    };

    confirmReal = () => {
        this.is_real_confirmed = true;
    };

    setPrefill = (prefill: ManualTraderStore['prefill']) => {
        this.prefill = prefill;
    };

    takePrefill = () => {
        const { prefill } = this;
        this.prefill = null;
        return prefill;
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
            runInAction(() => (this.accounts_error = getErrorMessage(e, 'Could not load your trading accounts.')));
        } finally {
            runInAction(() => (this.is_loading_accounts = false));
        }
    };

    // Opens (once) the authenticated socket for the current account and starts tracking its contracts.
    startTracking = async (): Promise<TradingSocket | null> => {
        const { account } = this;
        if (!account) return null;
        if (this.socket && this.socket_account_id === account.account_id) return this.socket;
        if (this.connecting) return this.connecting.catch(() => null);

        this.tracking_error = '';
        const socket = new TradingSocket();
        this.connecting = (async () => {
            await socket.open(await getTradingSocketUrl(account), () => this.onConnectionLost(socket));
            this.socket = socket;
            this.socket_account_id = account.account_id;
            this.subscribed.clear();
            runInAction(() => (this.is_tracking = true));

            // Buys and sells on this account, including ones made outside this page.
            socket
                .send({ transaction: 1, subscribe: 1 }, message => this.onTransaction(message as TTransactionMessage))
                .catch(() => undefined);

            const response = (await socket.send({ portfolio: 1 })) as {
                portfolio?: { contracts?: TPortfolioContract[] };
            };
            (response.portfolio?.contracts ?? []).forEach(c => this.track(c.contract_id));
            return socket;
        })();

        try {
            return await this.connecting;
        } catch (e) {
            socket.close();
            if (this.socket === socket) this.socket = null;
            runInAction(() => {
                this.is_tracking = false;
                this.tracking_error = getErrorMessage(e, 'Could not connect to your trades.');
            });
            return null;
        } finally {
            this.connecting = null;
        }
    };

    stopTracking = () => {
        const { socket } = this;
        this.socket = null;
        this.socket_account_id = '';
        this.subscribed.clear();
        this.is_tracking = false;
        socket?.close();
    };

    // Streams one contract until it is sold (proposal_open_contract with subscribe).
    private track(contract_id: number) {
        const { socket } = this;
        if (!socket || !contract_id || this.subscribed.has(contract_id)) return;
        this.subscribed.add(contract_id);
        socket
            .send({ proposal_open_contract: 1, contract_id, subscribe: 1 }, message =>
                this.onContractUpdate((message as { proposal_open_contract?: TPoc }).proposal_open_contract)
            )
            .catch(() => this.subscribed.delete(contract_id));
    }

    private onTransaction(message: TTransactionMessage) {
        const transaction = message.transaction;
        if (transaction?.contract_id && transaction.action === 'buy') this.track(transaction.contract_id);
    }

    private setMessage(message: string, kind: ManualTraderStore['message_kind']) {
        this.message = message;
        this.message_kind = kind;
    }

    clearMessage = () => {
        this.message = '';
    };

    // `max_price` is the ask price the user saw: the server rejects the buy if the price has moved above it.
    buy = async (params: TProposalParams, max_price: number, display_name = '') => {
        const { account } = this;
        if (this.is_busy || !account || this.needs_real_confirmation) return;
        if (account.currency !== params.currency) {
            this.setMessage('The quote currency does not match your account. Wait for a fresh quote.', 'error');
            return;
        }

        this.status = 'buying';
        this.setMessage('Placing your trade…', 'info');
        try {
            const socket = await this.startTracking();
            if (!socket) throw new Error(this.tracking_error || 'Could not connect to the trading server.');
            // Bought by parameters rather than by the public socket's proposal id, which may not be valid
            // on this separate connection; `price` still caps what is paid.
            const response = (await socket.send({ buy: '1', price: max_price, parameters: params })) as TBuyResponse;
            const bought = response.buy;
            if (!bought?.contract_id) throw new Error('The trade was not confirmed.');

            runInAction(() => {
                if (!this.positions.some(p => p.contract_id === bought.contract_id)) {
                    this.positions.unshift(
                        toPosition({
                            contract_id: bought.contract_id,
                            contract_type: params.contract_type,
                            shortcode: bought.shortcode,
                            underlying_symbol: params.underlying_symbol,
                            display_name,
                            currency: params.currency,
                            buy_price: bought.buy_price,
                            payout: bought.payout,
                            profit: 0,
                        })
                    );
                }
                this.setMessage(`Bought. Contract ID ${bought.contract_id}.`, 'info');
            });
            this.track(bought.contract_id);
        } catch (e) {
            runInAction(() => this.setMessage(getErrorMessage(e, 'The trade could not be placed.'), 'error'));
        } finally {
            runInAction(() => (this.status = 'idle'));
        }
    };

    sell = async (contract_id: number) => {
        const index = this.positions.findIndex(p => p.contract_id === contract_id);
        const position = this.positions[index];
        const { socket } = this;
        if (!position || !position.is_valid_to_sell || position.is_sell_requested || !socket) return;
        this.positions[index] = { ...position, is_sell_requested: true };
        try {
            // `price` is the minimum accepted: the current bid the user saw.
            await socket.send({ sell: contract_id, price: position.bid_price ?? 0 });
        } catch (e) {
            runInAction(() => {
                const i = this.positions.findIndex(p => p.contract_id === contract_id);
                if (i >= 0) this.positions[i] = { ...this.positions[i], is_sell_requested: false };
                this.setMessage(getErrorMessage(e, 'Could not sell the contract.'), 'error');
            });
        }
    };

    loadClosed = async () => {
        if (this.is_loading_closed) return;
        this.is_loading_closed = true;
        this.closed_error = '';
        try {
            const socket = await this.startTracking();
            if (!socket) throw new Error(this.tracking_error || 'Log in to see your trades.');
            const response = (await socket.send({
                profit_table: 1,
                description: 1,
                limit: 50,
                offset: 0,
                sort: 'DESC',
            })) as { profit_table?: { transactions?: TProfitTableRow[] } };
            const currency = this.account?.currency ?? '';
            runInAction(() => {
                this.closed = (response.profit_table?.transactions ?? []).map(row => toClosedPosition(row, currency));
            });
        } catch (e) {
            runInAction(() => (this.closed_error = getErrorMessage(e, 'Could not load closed trades.')));
        } finally {
            runInAction(() => (this.is_loading_closed = false));
        }
    };

    private onContractUpdate(poc?: TPoc) {
        if (!poc?.contract_id) return;
        const index = this.positions.findIndex(p => p.contract_id === Number(poc.contract_id));
        const previous = index >= 0 ? this.positions[index] : undefined;
        const next = toPosition(poc, previous);
        if (index >= 0) this.positions[index] = next;
        else this.positions.unshift(next);
        if (!next.is_sold || previous?.is_sold) return;

        // Settled: report the result, move it to Closed, stop streaming it.
        this.subscribed.delete(next.contract_id);
        const amount = `${Math.abs(next.profit).toFixed(2)} ${next.currency}`;
        if (next.profit > 0) this.setMessage(`Won ${amount} on contract ${next.contract_id}.`, 'win');
        else if (next.profit < 0) this.setMessage(`Lost ${amount} on contract ${next.contract_id}.`, 'loss');
        else this.setMessage(`Contract ${next.contract_id} closed even.`, 'info');
        this.closed = [
            {
                contract_id: next.contract_id,
                contract_type: next.contract_type,
                shortcode: next.shortcode,
                underlying_symbol: next.underlying_symbol,
                display_name: next.display_name,
                currency: next.currency,
                buy_price: next.buy_price,
                sell_price: toNumber(poc.sell_price, next.buy_price + next.profit),
                profit: next.profit,
                purchase_time: next.purchase_time,
                sell_time: next.sell_time ?? Math.floor(Date.now() / 1000),
            },
            ...this.closed.filter(c => c.contract_id !== next.contract_id),
        ];
        setTimeout(
            () =>
                runInAction(() => {
                    this.positions = this.positions.filter(p => p.contract_id !== next.contract_id);
                }),
            SETTLED_CARD_MS
        );
    }

    private onConnectionLost(socket: TradingSocket) {
        if (this.socket !== socket) return;
        runInAction(() => {
            this.socket = null;
            this.socket_account_id = '';
            this.subscribed.clear();
            this.is_tracking = false;
            if (!this.open_positions.length) return;
            this.tracking_error = 'Lost the live connection to your trades. Reconnecting…';
        });
        // One quiet retry; open contracts come back from `portfolio`.
        setTimeout(() => {
            if (this.has_token && !this.socket && this.open_positions.length) this.startTracking();
        }, 2000);
    }
}

export const manual_trader_store = new ManualTraderStore();
