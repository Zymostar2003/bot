import { MultiMatchBot, TMultiMatchSettings, TSend, validateMultiMatch } from '../multi-match-bot';

const settings = (patch: Partial<TMultiMatchSettings> = {}): TMultiMatchSettings => ({
    digits: [0, 9, 4, 5],
    stake: 1,
    symbol: '1HZ100V',
    currency: 'USD',
    ticks: 1,
    take_profit: 0,
    stop_loss: 0,
    recovery: 1,
    ...patch,
});

// A fake Deriv API: each round's exit digit comes from `exits` (undefined = no digit of the round wins);
// a winning contract pays 9.5 × its stake.
const fakeApi = (exits: (number | undefined)[], { failBuyOf }: { failBuyOf?: number } = {}) => {
    const buys: Record<string, unknown>[] = [];
    const contracts = new Map<number, { digit: number; stake: number; round: number }>();
    let next_id = 1;
    const send: TSend = async request => {
        if (request.buy) {
            const parameters = request.parameters as { barrier: string; amount: number };
            const digit = Number(parameters.barrier);
            if (digit === failBuyOf)
                return { error: { code: 'InsufficientBalance', message: 'Insufficient balance.' } };
            buys.push(request);
            const contract_id = next_id++;
            contracts.set(contract_id, { digit, stake: parameters.amount, round: Math.floor((buys.length - 1) / 4) });
            return { buy: { contract_id, buy_price: parameters.amount } };
        }
        if (request.proposal_open_contract) {
            const contract = contracts.get(request.contract_id as number)!;
            const won = exits[contract.round] === contract.digit;
            const profit = won ? contract.stake * 8.5 : -contract.stake;
            return { proposal_open_contract: { is_sold: 1, profit } };
        }
        return { error: { message: 'unexpected' } };
    };
    return { send, buys };
};

const runBot = async (send: TSend, s: TMultiMatchSettings, stopAfterRounds = 0) => {
    const bot = new MultiMatchBot(
        send,
        state => {
            if (stopAfterRounds && state.rounds.length >= stopAfterRounds) bot.stop();
        },
        { settle_poll_ms: 0, settle_timeout_ms: 1000 }
    );
    await bot.start(s);
    return bot.state;
};

describe('validateMultiMatch', () => {
    it('accepts the default four digits', () => {
        expect(validateMultiMatch(settings())).toEqual([]);
    });

    it('refuses the same digit twice, digits outside 0–9 and a tiny stake', () => {
        expect(validateMultiMatch(settings({ digits: [1, 6, 3, 6] }))).toContain('Each digit can be chosen only once.');
        expect(validateMultiMatch(settings({ digits: [1, 12, 3, 4] })).join(' ')).toMatch(/0 to 9/);
        expect(validateMultiMatch(settings({ stake: 0.1 })).join(' ')).toMatch(/at least 0.35/);
    });
});

describe('MultiMatchBot', () => {
    it('buys one Matches contract per digit, all in one round', async () => {
        const { send, buys } = fakeApi([4]);
        await runBot(send, settings(), 1);
        expect(buys).toHaveLength(4);
        expect(buys.map(b => (b.parameters as { barrier: string }).barrier)).toEqual(['0', '9', '4', '5']);
        expect(buys.every(b => (b.parameters as { contract_type: string }).contract_type === 'DIGITMATCH')).toBe(true);
    });

    it('counts a round where one digit comes up as a win: its payout minus the other stakes', async () => {
        const { send } = fakeApi([4]);
        const state = await runBot(send, settings(), 1);
        expect(state.rounds[0]).toMatchObject({ won: true, exit_digit: 4, profit: 5.5 });
        expect(state.wins).toBe(1);
        expect(state.total_profit).toBe(5.5);
    });

    it('counts a round where no digit comes up as a loss of every stake', async () => {
        const { send } = fakeApi([undefined]);
        const state = await runBot(send, settings(), 1);
        expect(state.rounds[0]).toMatchObject({ won: false, profit: -4 });
        expect(state.losses).toBe(1);
    });

    it('raises the stake after a losing round and resets it after a win', async () => {
        const { send, buys } = fakeApi([undefined, 0, undefined]);
        await runBot(send, settings({ recovery: 2 }), 3);
        const stakes = buys.map(b => (b.parameters as { amount: number }).amount);
        expect(stakes).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 1, 1, 1, 1]);
    });

    it('stops at take profit', async () => {
        const { send } = fakeApi([0, 9, 4, 5, 0]);
        const state = await runBot(send, settings({ take_profit: 10 }));
        expect(state.rounds).toHaveLength(2);
        expect(state.message).toBe('Take profit reached.');
    });

    it('does not start a round that could take the loss past the stop loss', async () => {
        const { send, buys } = fakeApi([undefined, undefined, undefined]);
        const state = await runBot(send, settings({ stop_loss: 10 }));
        // Two rounds lose 8; a third (4 staked) would reach −12.
        expect(state.rounds).toHaveLength(2);
        expect(buys).toHaveLength(8);
        expect(state.message).toMatch(/stop loss/);
    });

    it('stops and reports when a buy is refused, still counting the contracts that were bought', async () => {
        const { send } = fakeApi([undefined], { failBuyOf: 5 });
        const state = await runBot(send, settings());
        expect(state.rounds[0].profit).toBe(-3);
        expect(state.message).toBe('Stopped: Insufficient balance.');
        expect(state.is_running).toBe(false);
    });
});
