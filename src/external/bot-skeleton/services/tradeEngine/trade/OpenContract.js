import { getRoundedNumber } from '@/components/shared';
import { api_base } from '../../api/api-base';
import { contract as broadcastContract, contractStatus } from '../utils/broadcast';
import { openContractReceived, sell } from './state/actions';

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

                    // A contract the engine already finished on its expiry: pass on Deriv's later update (the sale)
                    // while no new contract is open, without running the bot again. Once the next contract is open
                    // it is dropped, so it can't replace that contract in the summary card.
                    if (this.settledContractId && contract.contract_id === this.settledContractId) {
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

                    this.data.contract = finished;

                    broadcastContract({ accountID: api_base.account_info.loginid, ...finished });

                    if (this.isSold || settles_on_expiry) {
                        if (settles_on_expiry) this.settledContractId = contract.contract_id;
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
                    } else {
                        this.store.dispatch(openContractReceived());
                    }
                }
            });
            api_base.pushSubscription(subscription);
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
