// Multi-Digit Matches bot: each round buys one "Matches" contract per chosen digit, all at the same moment, so
// that at most one of them wins (the last digit of the exit tick can only be one digit). It runs outside Bot
// Builder because the Bot Builder engine holds one contract at a time.
//
// A round wins when one chosen digit comes up: that contract pays out and the others lose their stakes. A round
// loses when none does: every stake is lost. Optional recovery multiplies the stake after a losing round.

export const MULTI_MATCH_DEFAULT_DIGITS = [0, 9, 4, 5];
export const MULTI_MATCH_MIN_STAKE = 0.35;

export type TMultiMatchSettings = {
    digits: number[];
    /** Stake per digit (each contract). */
    stake: number;
    symbol: string;
    currency: string;
    /** Contract length in ticks (1–10). */
    ticks: number;
    /** Stop once the session profit reaches this (0 = no limit). */
    take_profit: number;
    /** Stop before a round could take the session loss past this (0 = no limit). */
    stop_loss: number;
    /** Stake multiplier after a losing round; 1 keeps the stake the same. */
    recovery: number;
};

export type TMultiMatchContract = {
    digit: number;
    contract_id?: number;
    buy_price: number;
    profit?: number;
    error?: string;
};

export type TMultiMatchRound = {
    number: number;
    stake: number;
    contracts: TMultiMatchContract[];
    /** The last digit of the exit tick, when known. */
    exit_digit?: number;
    profit: number;
    won: boolean;
};

export type TMultiMatchState = {
    is_running: boolean;
    rounds: TMultiMatchRound[];
    wins: number;
    losses: number;
    total_profit: number;
    next_stake: number;
    /** Why the bot stopped, or what went wrong. */
    message: string;
};

type TResponse = { error?: { code?: string; message?: string }; [key: string]: unknown };
export type TSend = (request: Record<string, unknown>) => Promise<TResponse>;

const round2 = (value: number) => Math.round(value * 100) / 100;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Problems with the settings, as messages for the user; empty when they are fine. */
export const validateMultiMatch = (settings: TMultiMatchSettings): string[] => {
    const problems: string[] = [];
    const { digits, stake, ticks, recovery, take_profit, stop_loss } = settings;
    if (digits.length < 2 || digits.length > 9) problems.push('Choose between 2 and 9 digits.');
    if (digits.some(digit => !Number.isInteger(digit) || digit < 0 || digit > 9))
        problems.push('Each digit must be a whole number from 0 to 9.');
    if (new Set(digits).size !== digits.length) problems.push('Each digit can be chosen only once.');
    if (!(stake >= MULTI_MATCH_MIN_STAKE)) problems.push(`The stake must be at least ${MULTI_MATCH_MIN_STAKE}.`);
    if (!Number.isInteger(ticks) || ticks < 1 || ticks > 10) problems.push('Ticks must be from 1 to 10.');
    if (!(recovery >= 1) || recovery > 10) problems.push('The recovery multiplier must be from 1 to 10.');
    if (!(take_profit >= 0) || !(stop_loss >= 0)) problems.push('Take profit and stop loss cannot be negative.');
    return problems;
};

const contractRequest = (settings: TMultiMatchSettings, digit: number, stake: number) => ({
    amount: stake,
    basis: 'stake',
    contract_type: 'DIGITMATCH',
    currency: settings.currency,
    duration: settings.ticks,
    duration_unit: 't',
    symbol: settings.symbol,
    barrier: String(digit),
});

/** What one contract pays back in total if its digit comes up, for the preview ("if one wins"). */
export const fetchMatchPayout = async (send: TSend, settings: TMultiMatchSettings, stake: number) => {
    const response = await send({ proposal: 1, ...contractRequest(settings, settings.digits[0] ?? 0, stake) });
    if (response.error) throw new Error(response.error.message ?? 'Could not get a price.');
    const proposal = response.proposal as { payout?: number } | undefined;
    return Number(proposal?.payout ?? 0);
};

export class MultiMatchBot {
    state: TMultiMatchState = {
        is_running: false,
        rounds: [],
        wins: 0,
        losses: 0,
        total_profit: 0,
        next_stake: 0,
        message: '',
    };
    private stop_requested = false;
    private settle_poll_ms: number;
    private settle_timeout_ms: number;

    constructor(
        private readonly send: TSend,
        private readonly onChange: (state: TMultiMatchState) => void = () => undefined,
        { settle_poll_ms = 1000, settle_timeout_ms = 90000 } = {}
    ) {
        this.settle_poll_ms = settle_poll_ms;
        this.settle_timeout_ms = settle_timeout_ms;
    }

    private update(patch: Partial<TMultiMatchState>) {
        this.state = { ...this.state, ...patch };
        this.onChange(this.state);
    }

    /** Asks the bot to stop: the round in progress finishes (bought contracts run to their end) first. */
    stop() {
        this.stop_requested = true;
        if (this.state.is_running) this.update({ message: 'Stopping after this round…' });
    }

    async start(settings: TMultiMatchSettings) {
        if (this.state.is_running) return;
        const problems = validateMultiMatch(settings);
        if (problems.length) {
            this.update({ message: problems.join(' ') });
            return;
        }
        this.stop_requested = false;
        this.update({
            is_running: true,
            rounds: [],
            wins: 0,
            losses: 0,
            total_profit: 0,
            next_stake: settings.stake,
            message: '',
        });
        let message = 'Stopped.';
        try {
            message = await this.run(settings);
        } catch (error) {
            message = `Stopped: ${(error as Error)?.message ?? error}`;
        }
        this.update({ is_running: false, message });
    }

    private async run(settings: TMultiMatchSettings): Promise<string> {
        const { take_profit, stop_loss, recovery, digits } = settings;
        let stake = settings.stake;
        for (let number = 1; ; number++) {
            if (this.stop_requested) return 'Stopped.';
            const round_cost = round2(stake * digits.length);
            if (stop_loss > 0 && this.state.total_profit - round_cost < -stop_loss)
                return `Stopped: the next round (${round_cost} staked) could take the loss past the stop loss.`;

            const round = await this.playRound(settings, number, stake);
            const total_profit = round2(this.state.total_profit + round.profit);
            this.update({
                rounds: [round, ...this.state.rounds].slice(0, 50),
                wins: this.state.wins + (round.won ? 1 : 0),
                losses: this.state.losses + (round.won ? 0 : 1),
                total_profit,
            });
            const failed = round.contracts.find(contract => contract.error);
            if (failed) return `Stopped: ${failed.error}`;

            if (take_profit > 0 && total_profit >= take_profit) return 'Take profit reached.';
            if (stop_loss > 0 && total_profit <= -stop_loss) return 'Stop loss reached.';
            stake = round.won ? settings.stake : round2(stake * recovery);
            this.update({ next_stake: stake });
        }
    }

    private async playRound(settings: TMultiMatchSettings, number: number, stake: number): Promise<TMultiMatchRound> {
        // All buys go out together, so the contracts start on the same tick.
        const contracts: TMultiMatchContract[] = await Promise.all(
            settings.digits.map(async digit => {
                try {
                    const response = await this.send({
                        buy: 1,
                        price: stake,
                        parameters: contractRequest(settings, digit, stake),
                    });
                    if (response.error) return { digit, buy_price: 0, error: response.error.message ?? 'Buy failed.' };
                    const buy = response.buy as { contract_id: number; buy_price: number };
                    return { digit, contract_id: buy.contract_id, buy_price: Number(buy.buy_price) };
                } catch (error) {
                    return { digit, buy_price: 0, error: (error as Error)?.message ?? 'Buy failed.' };
                }
            })
        );
        const settled = await Promise.all(contracts.map(contract => this.settle(contract)));
        const profit = round2(settled.reduce((sum, contract) => sum + (contract.profit ?? 0), 0));
        const exit_digit = settled.find(contract => contract.profit !== undefined && contract.profit > 0)?.digit;
        return { number, stake, contracts: settled, exit_digit, profit, won: profit > 0 };
    }

    // Waits for a bought contract to finish and records its profit (asks again after a dropped connection).
    private async settle(contract: TMultiMatchContract): Promise<TMultiMatchContract> {
        if (!contract.contract_id) return contract;
        const started = Date.now();
        while (Date.now() - started < this.settle_timeout_ms) {
            await sleep(this.settle_poll_ms);
            try {
                const response = await this.send({ proposal_open_contract: 1, contract_id: contract.contract_id });
                const open = response.proposal_open_contract as { is_sold?: number; profit?: number } | undefined;
                if (!response.error && open?.is_sold) return { ...contract, profit: round2(Number(open.profit ?? 0)) };
            } catch {
                // The connection dropped: ask again on the next round of the loop.
            }
        }
        return { ...contract, error: `No result for the ${contract.digit} contract yet. Check your statement.` };
    }
}
