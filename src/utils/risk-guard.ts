// Risk guard: hard limits for a bot session (one press of Run). Any limit set to 0 is off.

export type TRiskGuardSettings = {
    enabled: boolean;
    stop_loss: number; // stop when the session is down this much
    take_profit: number; // stop when the session is up this much
    max_consecutive_losses: number;
    max_trades: number; // completed trades per run
    max_stake: number; // stop as soon as a trade is bought above this stake (runaway martingale)
};

export const DEFAULT_RISK_GUARD: TRiskGuardSettings = {
    enabled: true,
    stop_loss: 10,
    take_profit: 5,
    max_consecutive_losses: 4,
    max_trades: 15,
    max_stake: 20,
};

export type TGuardContract = { profit: number; buy_price: number; is_completed: boolean };

export type TRiskGuardStatus = {
    session_profit: number;
    consecutive_losses: number;
    trades: number;
    largest_stake: number;
    breach: string | null;
};

const money = (v: number) => v.toFixed(2);

// `contracts` in the order they were bought.
export function evaluateRiskGuard(contracts: TGuardContract[], s: TRiskGuardSettings): TRiskGuardStatus {
    let session_profit = 0;
    let consecutive_losses = 0;
    let trades = 0;
    let largest_stake = 0;
    contracts.forEach(c => {
        largest_stake = Math.max(largest_stake, c.buy_price || 0);
        if (!c.is_completed) return;
        trades += 1;
        session_profit += c.profit || 0;
        consecutive_losses = (c.profit || 0) > 0 ? 0 : consecutive_losses + 1;
    });

    let breach: string | null = null;
    if (s.enabled) {
        if (s.max_stake > 0 && largest_stake > s.max_stake)
            breach = `Stake ${money(largest_stake)} is above your maximum of ${money(s.max_stake)}`;
        else if (s.stop_loss > 0 && session_profit <= -s.stop_loss)
            breach = `Stop loss reached: ${money(session_profit)} (limit −${money(s.stop_loss)})`;
        else if (s.take_profit > 0 && session_profit >= s.take_profit)
            breach = `Take profit reached: +${money(session_profit)} (target ${money(s.take_profit)})`;
        else if (s.max_consecutive_losses > 0 && consecutive_losses >= s.max_consecutive_losses)
            breach = `${consecutive_losses} losses in a row (limit ${s.max_consecutive_losses})`;
        else if (s.max_trades > 0 && trades >= s.max_trades) breach = `${trades} trades done (limit ${s.max_trades})`;
    }
    return { session_profit, consecutive_losses, trades, largest_stake, breach };
}
