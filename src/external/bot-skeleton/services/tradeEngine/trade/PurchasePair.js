import { aiMode } from '@/utils/ai-mode/ai-mode';
import { localize } from '@deriv-com/translations';
import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import {
    contract as broadcastContract,
    contractCorrected,
    contractStatus,
    info,
    log,
    notify,
} from '../utils/broadcast';
import { doUntilDone } from '../utils/helpers';
import { openContractReceived, purchaseSuccessful, sell } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';
import { isFinalOnExpiry, withFinalValue } from './OpenContract';
import { combinePair, pairBuyRequests, pairFlags } from './pair';
import { canSettleFromTicks, settleFromTicks } from './tick-settle';

export const PAIR_SIZE = 2;

// Buying two contracts on the same tick (the "Purchase … and … at the same time" block), e.g. Over 5 and Under 4.
// Both buy requests go to Deriv together. The bot then follows both contracts: each one is shown, counted in the
// totals and logged on its own, and the bot's After Purchase runs once both are over, reading the two as one
// (combined stake and profit: a win when the pair made money overall). Sell conditions see the pair the same way.
export default Engine =>
    class PurchasePair extends Engine {
        purchasePair(legs) {
            // Like Purchase: one buy per run of Purchase conditions.
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }
            // A buy is already on its way (Purchase.js): don't send a second one.
            if (this.buy_in_flight) {
                return Promise.resolve();
            }
            const is_valid = Array.isArray(legs) && legs.length === PAIR_SIZE && legs.every(leg => leg?.contract_type);
            if (!is_valid) {
                return Promise.reject({
                    error: {
                        code: 'InvalidPair',
                        message: localize('Choose the two contract types to buy at the same time.'),
                    },
                });
            }

            // AI mode (utils/ai-mode) may hold the purchase until the pullback it waits for is in, as for Purchase.
            if (aiMode.is_armed) {
                this.buy_in_flight = true;
                return this.$scope.ticksService.request({ symbol: this.symbol }).then(
                    ticks => {
                        this.buy_in_flight = false;
                        if (this.store.getState().scope !== BEFORE_PURCHASE) return undefined;
                        if (!aiMode.allowPurchase(this.symbol, ticks ?? [], this.getPipSize())) return undefined;
                        return this.buyPair(legs);
                    },
                    error => {
                        this.buy_in_flight = false;
                        throw error;
                    }
                );
            }
            return this.buyPair(legs);
        }

        buyPair(legs) {
            const requests = pairBuyRequests(legs, this.tradeOptions);
            this.isSold = false;
            contractStatus({
                id: 'contract.purchase_sent',
                data: requests.reduce((total, request) => total + Number(request.price), 0),
            });

            this.buy_in_flight = true;
            return Promise.allSettled(requests.map(request => doUntilDone(() => api_base.api.send(request)))).then(
                results => {
                    this.buy_in_flight = false;
                    const bought = results
                        .map((result, index) => ({ buy: result.value?.buy, leg: legs[index] }))
                        .filter(({ buy }) => buy);
                    const failure = results.find(result => result.status === 'rejected')?.reason;
                    // Nothing bought: the bot stops on the error, as it does when a Purchase fails.
                    if (!bought.length) throw failure;
                    if (failure) {
                        notify(
                            'warn',
                            localize('Only one of the two contracts was bought: {{reason}}', {
                                reason: failure.error?.message ?? failure.message ?? '',
                            })
                        );
                    }
                    this.onPairBought(bought);
                }
            );
        }

        onPairBought(bought) {
            this.pair = {
                ids: bought.map(({ buy }) => buy.contract_id),
                buys: Object.fromEntries(bought.map(({ buy }) => [buy.contract_id, buy])),
                contracts: {},
                finished: {},
            };
            this.contractId = bought[0].buy.contract_id;
            this.purchase_payout = bought[0].buy.payout;
            this.store.dispatch(purchaseSuccessful());

            if (this.is_proposal_subscription_required) {
                this.renewProposalsOnPurchase();
            }
            aiMode.onPurchased();

            bought.forEach(({ buy, leg }) => {
                contractStatus({ id: 'contract.purchase_received', data: buy.transaction_id, buy });
                log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type: leg.contract_type,
                    buy_price: buy.buy_price,
                });
            });
        }

        /** Whether Deriv's update is for one of the pair's contracts (those are handled by onPairContract). */
        isPairContract(contract_id) {
            return Boolean(this.pair?.ids.includes(contract_id));
        }

        /**
         * Whether the bot counts this contract of the pair itself (the totals and the journal): while it runs, and
         * once it has. The app's backup for contracts the bot lost track of (Transactions) leaves those alone. Once
         * the bot is stopped it no longer hears about the pair, so a contract still open then is left to the backup.
         */
        countsPairContract(contract_id) {
            if (!this.isPairContract(contract_id)) return false;
            return Boolean(this.pair.finished[contract_id]) || !this.$scope?.stopped;
        }

        onPairContract(contract) {
            const { pair } = this;
            const done = pair.finished[contract.contract_id];
            if (done) {
                // Already finished here (at expiry or from the tick stream): Deriv's later update (the sale) is only
                // checked and passed on, once the pair is over and no new contract is open.
                this.checkPairSettlement(done, contract);
                if (!this.contractId) broadcastContract({ accountID: api_base.account_info.loginid, ...contract });
                return;
            }

            pair.contracts[contract.contract_id] = contract;
            const settles_on_expiry = !contract.is_sold && isFinalOnExpiry(contract);
            if (contract.is_sold || settles_on_expiry) {
                this.finishPairContract(settles_on_expiry ? withFinalValue(contract) : contract);
                return;
            }

            broadcastContract({ accountID: api_base.account_info.loginid, ...contract });
            this.updatePairState();
            this.store.dispatch(openContractReceived());
            this.settlePairFromTicks();
        }

        updatePairState() {
            const { pair } = this;
            const open = pair.ids
                .filter(id => !pair.finished[id])
                .map(id => pair.contracts[id])
                .filter(Boolean);
            const flags = pairFlags(open, Object.keys(pair.finished).length, pair.ids.length);
            this.isSold = flags.is_sold;
            this.isSellAvailable = !flags.is_sold && flags.is_sell_available;
            this.isExpired = flags.is_expired;
            this.hasEntryTick = open.length > 0 && open.every(c => Boolean(c.entry_tick));

            const known = pair.ids.map(id => pair.finished[id]?.contract ?? pair.contracts[id]).filter(Boolean);
            if (known.length) this.data.contract = combinePair(known, false);
        }

        // One contract of the pair is over: shown, counted and logged on its own. Once both are, the bot moves on
        // to After Purchase with the two read as one.
        finishPairContract(finished) {
            const { pair } = this;
            // Deriv's own result is still compared for a contract finished from the tick stream.
            pair.finished[finished.contract_id] = { contract: finished, checked: !finished.settled_from_ticks };
            broadcastContract({ accountID: api_base.account_info.loginid, ...finished });
            this.updateTotals(finished);

            if (Object.keys(pair.finished).length < pair.ids.length) {
                this.updatePairState();
                return;
            }

            const combined = combinePair(
                pair.ids.map(id => pair.finished[id].contract),
                true
            );
            this.data.contract = combined;
            this.isSold = true;
            this.contractId = '';
            clearTimeout(this.transaction_recovery_timeout);
            contractStatus({ id: 'contract.sold', data: combined.transaction_ids?.sell, contract: combined });

            if (this.afterPromise) {
                this.afterPromise();
            }
            this.store.dispatch(sell());
        }

        // Rise/Fall pairs (e.g. Rise and Fall together) finish from the tick stream like a single contract does
        // (tick-settle.js), each contract on its own.
        settlePairFromTicks(ticks) {
            const { pair } = this;
            if (!pair || this.isSold) return;
            const options = this.tradeOptions ?? {};
            pair.ids.forEach(id => {
                if (pair.finished[id] || this.isSold) return;
                const contract = pair.contracts[id];
                if (!contract || !canSettleFromTicks(contract.contract_type)) return;
                const symbol = contract.underlying ?? this.symbol;
                const stream = ticks && symbol === this.symbol ? ticks : this.$scope?.ticksService?.ticks?.get(symbol);
                const finished = settleFromTicks(contract, stream, {
                    tick_count: options.duration_unit === 't' ? Number(options.duration) : undefined,
                    payout: pair.buys[id]?.payout,
                    pip: this.getPipSize?.(),
                    has_barrier: options.barrierOffset !== undefined || options.prediction !== undefined,
                });
                if (finished) this.finishPairContract(finished);
            });
        }

        // Deriv's result for a contract finished from the tick stream: should it differ, the totals take Deriv's.
        checkPairSettlement(done, contract) {
            if (done.checked) return;
            if (!contract.is_sold && !isFinalOnExpiry(contract)) return;
            done.checked = true;
            const deriv = withFinalValue(contract);
            if (Number(deriv.profit) === Number(done.contract.profit)) return;

            this.correctTotals(done.contract, deriv);
            contractCorrected({ accountID: api_base.account_info.loginid, ...deriv });
            notify(
                'warn',
                localize('Deriv settled contract {{id}} at {{profit}}; the totals now use that result.', {
                    id: contract.contract_id,
                    profit: deriv.profit,
                })
            );
        }

        /** After a reconnect: ask Deriv for each contract of the pair still open (see recoverOpenContract). */
        recoverPairContracts() {
            const { pair } = this;
            if (!pair || this.isSold || !api_base.api) return;
            pair.ids
                .filter(id => !pair.finished[id])
                .forEach(contract_id =>
                    Promise.resolve(api_base.api.send({ proposal_open_contract: 1, contract_id })).catch(
                        () => undefined
                    )
                );
        }

        /** Sell at market for a pair: sells each of its contracts that Deriv lets sell now. */
        sellPairAtMarket() {
            const { pair } = this;
            const sellable = pair.ids.filter(id => !pair.finished[id] && pair.contracts[id]?.is_valid_to_sell);
            return Promise.all(
                sellable.map(contract_id =>
                    doUntilDone(() => api_base.api.send({ sell: contract_id, price: 0 }))
                        .then(response => {
                            log(LogTypes.SELL, { sold_for: response?.sell?.sold_for });
                            return api_base.api.send({ proposal_open_contract: 1, contract_id });
                        })
                        // Already over, or too close to expiry to sell: it finishes by itself.
                        .catch(() => undefined)
                )
            ).then(() => {
                contractStatus('purchase.sold');
                this.waitForAfter();
            });
        }
    };
