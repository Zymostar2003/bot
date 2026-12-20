import { getRoundedNumber } from '@/components/shared';
import { localize } from '@deriv-com/translations';
import { observer as globalObserver } from '../../../utils/observer';
import { API_RESUBSCRIBED_EVENT, api_base } from '../../api/api-base';
import { contract as broadcastContract, contractCorrected, contractStatus, notify } from '../utils/broadcast';
import { openContractReceived, sell } from './state/actions';
import { canSettleFromTicks, settleFromTicks, tickSettlementDrift } from './tick-settle';

// Contracts whose value is fixed once they expire (the result is decided by the exit tick). Multipliers and
// accumulators are left out: they end by being sold, not by expiring.
export const isFinalOnExpiry = contract =>
    Boolean(contract.is_expired) &&
    Boolean(contract.exit_tick_time ?? contract.exit_spot_time) &&
    contract.bid_price !== undefined &&
    contract.bid_price !== null &&
    !/^(MULTUP|MULTDOWN|ACCU)/.test(contract.contract_type ?? '');

// The expired contract with its final value as the sale price, which the totals and the result read.
export const withFinalValue = contract => {
    const sell_price = contract.sell_price ?? contract.bid_price;
    return {
        ...contract,
        sell_price,
        profit: contract.profit ?? getRoundedNumber(Number(sell_price) - Number(contract.buy_price), contract.currency),
    };
};

export default Engine =>
    class OpenContract extends Engine {
        observeOpenContract() {
            if (!api_base.api) return;
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'proposal_open_contract') {
                    const contract = data.proposal_open_contract;
                    if (!contract) return;

                    // One of two contracts bought together (PurchasePair.js).
                    if (this.isPairContract?.(contract.contract_id)) {
                        this.onPairContract(contract);
                        return;
                    }

                    // A contract the engine already finished (on its expiry, or from the tick stream): pass on Deriv's
                    // later update (the sale) while no new contract is open, without running the bot again. Once the
                    // next contract is open it is dropped, so it can't replace that contract in the summary card.
                    if (this.settledContractId && contract.contract_id === this.settledContractId) {
                        this.checkTickSettlement(contract);
                        if (!this.contractId)
                            broadcastContract({ accountID: api_base.account_info.loginid, ...contract });
                        if (contract.is_sold) this.settledContractId = '';
                        return;
                    }

                    if (!this.expectedContractId(contract?.contract_id)) {
                        return;
                    }

                    this.setContractFlags(contract);

                    // Deriv reports a contract expired, with its exit tick and final value, a moment before it
                    // reports it sold. The result is already decided then, so the bot moves on at expiry: on
                    // 1-second markets the next contract starts a tick sooner, on 2-second ones on the next tick.
                    const settles_on_expiry = !this.isSold && isFinalOnExpiry(contract);
                    const finished = settles_on_expiry ? withFinalValue(contract) : contract;

                    if (this.isSold || settles_on_expiry) {
                        this.finishContract(finished, settles_on_expiry);
                        return;
                    }

                    this.data.contract = contract;
                    broadcastContract({ accountID: api_base.account_info.loginid, ...contract });
                    this.store.dispatch(openContractReceived());
                    // The exit tick may already be in the tick stream (Deriv's entry tick update can trail it).
                    this.settleFromTickStream();
                }
            });
            api_base.pushSubscription(subscription);

            // Reconnected (Wi-Fi glitch): Deriv's stream only lists contracts still open, so a contract that ended
            // while the page was offline would leave the bot waiting for ever. Ask for it by id instead.
            const onResubscribed = () => this.recoverOpenContract();
            globalObserver.register(API_RESUBSCRIBED_EVENT, onResubscribed);
            api_base.pushSubscription({
                unsubscribe: () => {
                    if (globalObserver.isRegistered(API_RESUBSCRIBED_EVENT))
                        globalObserver.unregister(API_RESUBSCRIBED_EVENT, onResubscribed);
                },
            });
        }

        recoverOpenContract() {
            if (this.isPairContract?.(this.contractId)) {
                this.recoverPairContracts();
                return;
            }
            const contract_id = this.contractId;
            if (!contract_id || this.isSold || !api_base.api) return;
            Promise.resolve(api_base.api.send({ proposal_open_contract: 1, contract_id })).catch(() => undefined);
        }

        // The contract is over: totals, the journal, then the bot's After Purchase. `settled_early`: before Deriv's
        // sale, so Deriv's later updates for it are only passed on (see above).
        finishContract(finished, settled_early) {
            this.data.contract = finished;
            broadcastContract({ accountID: api_base.account_info.loginid, ...finished });

            if (settled_early) this.settledContractId = finished.contract_id;
            this.isSold = true;
            this.contractId = '';
            clearTimeout(this.transaction_recovery_timeout);
            this.updateTotals(finished);
            contractStatus({
                id: 'contract.sold',
                data: finished.transaction_ids?.sell,
                contract: finished,
            });

            if (this.afterPromise) {
                this.afterPromise();
            }

            this.store.dispatch(sell());
        }

        // Rise/Fall on ticks: finish the open contract as soon as its exit tick is in the bot's tick stream
        // (tick-settle.js), instead of waiting for Deriv to report it. Called on every tick and contract update.
        settleFromTickStream(ticks) {
            if (!this.contractId || this.isSold) return;
            if (this.isPairContract?.(this.contractId)) {
                this.settlePairFromTicks(ticks);
                return;
            }
            const contract = this.data.contract;
            if (!contract || contract.contract_id !== this.contractId) return;
            if (!canSettleFromTicks(contract.contract_type)) return;

            const symbol = contract.underlying ?? this.symbol;
            const is_own_stream = ticks && symbol === this.symbol;
            const stream = is_own_stream ? ticks : this.$scope?.ticksService?.ticks?.get(symbol);
            const options = this.tradeOptions ?? {};
            const finished = settleFromTicks(contract, stream, {
                tick_count: options.duration_unit === 't' ? Number(options.duration) : undefined,
                payout: this.purchase_payout,
                pip: this.getPipSize?.(),
                has_barrier: options.barrierOffset !== undefined || options.prediction !== undefined,
            });
            if (!finished) return;

            this.tick_settlement = { contract_id: finished.contract_id, contract: finished, checked: false };
            this.finishContract(finished, true);
        }

        // Deriv's own result for a contract finished from the tick stream. Should it ever differ, the totals the
        // bot reads (Total Profit, Take Profit/Stop Loss) and the transaction list take Deriv's result.
        checkTickSettlement(contract) {
            const local = this.tick_settlement;
            if (!local || local.checked || local.contract_id !== contract.contract_id) return;
            const is_final = Boolean(contract.is_sold) || isFinalOnExpiry(contract);
            if (!is_final) return;
            local.checked = true;

            const deriv = withFinalValue(contract);
            // The bot read T0 → TN from its own tick stream; Deriv's entry_spot → exit_tick decides. Log any
            // difference in the ticks even when the result agrees, so a misaligned stream shows up.
            const drift = tickSettlementDrift(local.contract, deriv, this.getPipSize?.());
            if (drift.length) {
                // eslint-disable-next-line no-console
                console.warn('[tick-settle] client vs Deriv drift on contract', contract.contract_id, drift);
            }
            if (Number(deriv.profit) === Number(local.contract.profit)) return;

            this.correctTotals(local.contract, deriv);
            contractCorrected({ accountID: api_base.account_info.loginid, ...deriv });
            notify(
                'warn',
                localize('Deriv settled contract {{id}} at {{profit}}; the totals now use that result.', {
                    id: contract.contract_id,
                    profit: deriv.profit,
                })
            );
        }

        waitForAfter() {
            return new Promise(resolve => {
                this.afterPromise = resolve;
            });
        }

        setContractFlags(contract) {
            const { is_expired, is_valid_to_sell, is_sold, entry_tick } = contract;

            this.isSold = Boolean(is_sold);
            this.isSellAvailable = !this.isSold && Boolean(is_valid_to_sell);
            this.isExpired = Boolean(is_expired);
            this.hasEntryTick = Boolean(entry_tick);
        }

        expectedContractId(contractId) {
            return this.contractId && contractId === this.contractId;
        }

        getSellPrice() {
            const { bid_price: bidPrice, buy_price: buyPrice, currency } = this.data.contract;
            return getRoundedNumber(Number(bidPrice) - Number(buyPrice), currency);
        }
    };
