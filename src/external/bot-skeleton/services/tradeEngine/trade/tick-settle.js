import { getRoundedNumber } from '@/components/shared';

// Rise/Fall on ticks is decided by two prices the bot already has: Deriv's entry tick (in the open contract) and
// the exit tick, which reaches the bot's tick stream before Deriv reports the contract expired. Reading the result
// there lets the next contract go in on the very next tick of a 2-second index. Deriv's own result still follows;
// OpenContract.js compares the two and corrects the totals if they ever differ.
const RISE_FALL = {
    CALL: (entry, exit) => exit > entry,
    PUT: (entry, exit) => exit < entry,
    CALLE: (entry, exit) => exit >= entry,
    PUTE: (entry, exit) => exit <= entry,
};

export const canSettleFromTicks = contract_type => Boolean(RISE_FALL[contract_type]);

const sameQuote = (a, b, pip) => Number(a).toFixed(pip) === Number(b).toFixed(pip);

/**
 * The contract as it finished, read from the tick stream, or null while that can't be done safely: not Rise/Fall
 * on ticks, entry tick not known yet, exit tick not in yet, or a gap or mismatch in the stream (Deriv decides then).
 *
 * @param {object} contract  Deriv's open contract (proposal_open_contract).
 * @param {{epoch: number, quote: number}[]} ticks  The bot's tick stream for the contract's market, oldest first.
 * @param {{tick_count?: number, payout?: number, pip?: number, has_barrier?: boolean}} fallback  From the purchase:
 *   fields Deriv left out, and whether the bot set a barrier.
 */
export const settleFromTicks = (contract, ticks, fallback = {}) => {
    if (!contract || contract.is_sold || contract.is_expired) return null;
    const decide = RISE_FALL[contract.contract_type];
    if (!decide) return null;

    const tick_count = Number(contract.tick_count ?? fallback.tick_count);
    const payout = Number(contract.payout ?? fallback.payout);
    const buy_price = Number(contract.buy_price);
    const entry_time = Number(contract.entry_tick_time);
    const entry_quote = contract.entry_tick ?? contract.entry_spot;
    const pip = Number.isInteger(fallback.pip) ? fallback.pip : 2;
    if (!(tick_count >= 1) || !(payout > 0) || !(buy_price >= 0) || !entry_time || entry_quote === undefined)
        return null;
    if (!Array.isArray(ticks) || ticks.length < 2) return null;

    const start = ticks.findIndex(t => Number(t.epoch) === entry_time);
    if (start < 1) return null;
    if (!sameQuote(ticks[start].quote, entry_quote, pip)) return null;
    // A barrier away from the entry makes it Higher/Lower, decided against that barrier: leave it to Deriv.
    if (fallback.has_barrier) return null;
    if (contract.barrier !== undefined && contract.barrier !== null && !sameQuote(contract.barrier, entry_quote, pip))
        return null;
    const exit = ticks[start + tick_count];
    if (!exit) return null;

    // Ticks must be evenly spaced from the one before the entry through the exit, so none is missing.
    const step = Number(ticks[start].epoch) - Number(ticks[start - 1].epoch);
    if (!(step > 0)) return null;
    for (let i = start; i < start + tick_count; i++) {
        if (Number(ticks[i + 1].epoch) - Number(ticks[i].epoch) !== step) return null;
    }

    const won = decide(Number(Number(entry_quote).toFixed(pip)), Number(Number(exit.quote).toFixed(pip)));
    const value = won ? payout : 0;
    const exit_display = Number(exit.quote).toFixed(pip);
    return {
        ...contract,
        is_expired: 1,
        is_settleable: 1,
        is_valid_to_sell: 0,
        status: won ? 'won' : 'lost',
        exit_tick: Number(exit.quote),
        exit_tick_display_value: exit_display,
        exit_tick_time: Number(exit.epoch),
        exit_spot: Number(exit.quote),
        exit_spot_display_value: exit_display,
        current_spot: Number(exit.quote),
        current_spot_display_value: exit_display,
        current_spot_time: Number(exit.epoch),
        bid_price: value,
        sell_price: value,
        profit: getRoundedNumber(value - buy_price, contract.currency),
        settled_from_ticks: true,
    };
};
