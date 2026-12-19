import { getRoundedNumber } from '@/components/shared';
import { tradeOptionToBuy } from '../utils/helpers';

// Two contracts bought on the same tick ("Purchase … and … at the same time", e.g. Over 5 and Under 4): the
// helpers that don't depend on the engine's state.

/**
 * One buy request per contract, sent together. A contract's own prediction (its digit for Over/Under,
 * Matches/Differs, its tick for High/Low ticks) replaces the one in Trade options, and only for a trade type that
 * takes a prediction: on Rise/Fall it would turn into a barrier, so it is ignored there.
 *
 * @param {{contract_type: string, prediction?: number}[]} legs
 * @param {object} trade_options  The bot's trade options (Trade options block).
 */
export const pairBuyRequests = (legs, trade_options) =>
    legs.map(({ contract_type, prediction }) => {
        const has_prediction = trade_options.prediction !== undefined;
        const own_prediction = has_prediction && prediction !== undefined && prediction !== null && prediction !== '';
        return tradeOptionToBuy(contract_type, {
            ...trade_options,
            ...(own_prediction ? { prediction: Number(prediction) } : {}),
        });
    });

const sum = (contracts, read) => contracts.reduce((total, contract) => total + (Number(read(contract)) || 0), 0);

/**
 * Both contracts as one, for the bot's blocks: Purchase conditions' results (Result is Win/Loss, Contract details)
 * and the Sell conditions' sell price. Stakes, values and profits are added up, so the result is a win when the pair
 * made money overall. Ticks and times are the first contract's (both were bought on the same tick).
 *
 * @param {object[]} contracts  Deriv's contracts (proposal_open_contract), the finished ones with their sale value.
 * @param {boolean} finished  Every contract is over: the values are final.
 */
export const combinePair = (contracts, finished) => {
    const [first] = contracts;
    const { currency } = first;
    const value = contract =>
        contract.is_sold || contract.sell_price !== undefined ? contract.sell_price : contract.bid_price;
    const buy_price = getRoundedNumber(
        sum(contracts, c => c.buy_price),
        currency
    );
    const current_value = getRoundedNumber(sum(contracts, value), currency);
    const profit = getRoundedNumber(current_value - buy_price, currency);
    return {
        ...first,
        contract_type: contracts.map(c => c.contract_type).join(' + '),
        buy_price,
        bid_price: current_value,
        ...(finished ? { sell_price: current_value, is_sold: 1, status: profit < 0 ? 'lost' : 'won' } : {}),
        profit,
        transaction_ids: { ...first.transaction_ids },
        pair: contracts,
    };
};

/** Whether the pair can be sold now, and whether it is over, from its contracts' latest state. */
export const pairFlags = (open_contracts, finished_count, total) => ({
    is_sold: finished_count === total,
    is_sell_available: open_contracts.some(c => !c.is_sold && Boolean(c.is_valid_to_sell)),
    is_expired: open_contracts.length > 0 && open_contracts.every(c => Boolean(c.is_expired)),
});
