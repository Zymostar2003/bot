import { aiMode } from '@/utils/ai-mode/ai-mode';
import { LogTypes } from '../../../constants/messages';
import { api_base } from '../../api/api-base';
import { contractStatus, info, log, notify } from '../utils/broadcast';
import { doUntilDone, getUUID, recoverFromError, tradeOptionToBuy } from '../utils/helpers';
import { purchaseSuccessful } from './state/actions';
import { BEFORE_PURCHASE } from './state/constants';

let delayIndex = 0;
let purchase_reference;

aiMode.notify = notify;

export default Engine =>
    class Purchase extends Engine {
        purchase(contract_type) {
            // Prevent calling purchase twice
            if (this.store.getState().scope !== BEFORE_PURCHASE) {
                return Promise.resolve();
            }
            // A buy is already on its way (scope only changes once Deriv confirms it): a second call now would buy
            // a second contract.
            if (this.buy_in_flight) {
                return Promise.resolve();
            }

            // AI mode (utils/ai-mode) may hold this purchase until the pullback it waits for is in; the
            // before-purchase loop then asks again on the next tick.
            if (aiMode.is_armed) {
                this.buy_in_flight = true;
                return this.$scope.ticksService.request({ symbol: this.symbol }).then(
                    ticks => {
                        this.buy_in_flight = false;
                        if (this.store.getState().scope !== BEFORE_PURCHASE) return undefined;
                        if (!aiMode.allowPurchase(this.symbol, ticks ?? [], this.getPipSize())) return undefined;
                        return this.buy(contract_type);
                    },
                    error => {
                        this.buy_in_flight = false;
                        throw error;
                    }
                );
            }
            return this.buy(contract_type);
        }

        buy(contract_type) {
            const onSuccess = response => {
                // Don't unnecessarily send a forget request for a purchased contract.
                const { buy } = response;

                contractStatus({
                    id: 'contract.purchase_received',
                    data: buy.transaction_id,
                    buy,
                });

                this.contractId = buy.contract_id;
                // A single contract now: Deriv's updates for an earlier pair (PurchasePair.js) are no longer followed.
                this.pair = null;
                // The payout, in case Deriv's open contract leaves it out (tick-settle.js).
                this.purchase_payout = buy.payout;
                this.store.dispatch(purchaseSuccessful());
                this.buy_in_flight = false;

                if (this.is_proposal_subscription_required) {
                    this.renewProposalsOnPurchase();
                }

                delayIndex = 0;
                aiMode.onPurchased();
                log(LogTypes.PURCHASE, { longcode: buy.longcode, transaction_id: buy.transaction_id });
                info({
                    accountID: this.accountInfo.loginid,
                    totalRuns: this.updateAndReturnTotalRuns(),
                    transaction_ids: { buy: buy.transaction_id },
                    contract_type,
                    buy_price: buy.buy_price,
                });
            };
            const onFailure = error => {
                this.buy_in_flight = false;
                throw error;
            };
            this.buy_in_flight = true;

            if (this.is_proposal_subscription_required) {
                const { id, askPrice } = this.selectProposal(contract_type);

                const action = () => api_base.api.send({ buy: id, price: askPrice });

                this.isSold = false;

                contractStatus({
                    id: 'contract.purchase_sent',
                    data: askPrice,
                });

                if (!this.options.timeMachineEnabled) {
                    return doUntilDone(action).then(onSuccess, onFailure);
                }

                return recoverFromError(
                    action,
                    (errorCode, makeDelay) => {
                        // Before Purchase runs again and buys afresh.
                        this.buy_in_flight = false;
                        // if disconnected no need to resubscription (handled by live-api)
                        if (errorCode !== 'DisconnectError') {
                            this.renewProposalsOnPurchase();
                        } else {
                            this.clearProposals();
                        }

                        const unsubscribe = this.store.subscribe(() => {
                            const { scope, proposalsReady } = this.store.getState();
                            if (scope === BEFORE_PURCHASE && proposalsReady) {
                                makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                                unsubscribe();
                            }
                        });
                    },
                    ['PriceMoved', 'InvalidContractProposal'],
                    delayIndex++
                ).then(onSuccess, onFailure);
            }
            const trade_option = tradeOptionToBuy(contract_type, this.tradeOptions);
            const action = () => api_base.api.send(trade_option);

            this.isSold = false;

            contractStatus({
                id: 'contract.purchase_sent',
                data: this.tradeOptions.amount,
            });

            if (!this.options.timeMachineEnabled) {
                return doUntilDone(action).then(onSuccess, onFailure);
            }

            return recoverFromError(
                action,
                (errorCode, makeDelay) => {
                    this.buy_in_flight = false;
                    if (errorCode === 'DisconnectError') {
                        this.clearProposals();
                    }
                    const unsubscribe = this.store.subscribe(() => {
                        const { scope } = this.store.getState();
                        if (scope === BEFORE_PURCHASE) {
                            makeDelay().then(() => this.observer.emit('REVERT', 'before'));
                            unsubscribe();
                        }
                    });
                },
                ['PriceMoved', 'InvalidContractProposal'],
                delayIndex++
            ).then(onSuccess, onFailure);
        }
        getPurchaseReference = () => purchase_reference;
        regeneratePurchaseReference = () => {
            purchase_reference = getUUID();
        };
    };
