import { priceKey, replayBot, TICK_LIST_SIZE, TReplayInput, TTradeOptions } from '../replay';
import { runPastTicksTest } from '../run-test';

// The worker runs the replay in this process: a stand-in that answers like replay.worker.ts.
const posted: TReplayInput[] = [];
let stuck = false;
jest.mock('../create-worker', () => ({
    createReplayWorker: () => {
        const worker = {
            onmessage: null as null | ((event: { data: unknown }) => void),
            onerror: null,
            terminate: jest.fn(),
            postMessage: (input: TReplayInput) => {
                posted.push(input);
                if (stuck) return;
                setTimeout(() => worker.onmessage?.({ data: replayBot(input) }), 0);
            },
        };
        return worker;
    },
}));

const options = (amount: number): TTradeOptions => ({
    amount,
    basis: 'stake',
    currency: 'USD',
    duration: 1,
    duration_unit: 't',
    prediction: 4,
    symbol: 'R_25',
});

// A martingale bot: Over 4 at 1, doubling after each loss, three trades a run.
const MARTINGALE = `
var Stake = 1, Trades = 0;
var BinaryBotPrivateHasCalledTradeOptions = false;
Bot.init('', { symbol: 'R_25' });
while (true) {
    Bot.start({ duration: 1, duration_unit: 't', currency: 'USD', amount: Stake, prediction: 4, basis: 'stake' });
    while (watch('before')) Bot.purchase('DIGITOVER');
    while (watch('during')) {}
    Trades++;
    if (Bot.isResult('win')) Stake = 1; else Stake = Stake * 2;
    if (Trades >= 3) break;
}`;

const START = 1_800_000_000;
const ticksOf = (digits: number[]) => {
    const all = [...new Array(TICK_LIST_SIZE - 1).fill(0), ...digits];
    return {
        symbol: 'R_25',
        pip: 2,
        epochs: Float64Array.from(all.map((_, k) => START + 2 * k)),
        quotes: Float64Array.from(all.map(digit => 100 + digit / 100)),
    };
};

const PAYOUTS: Record<number, number> = { 1: 1.95, 2: 3.91, 4: 7.81 };

describe('past-ticks test', () => {
    beforeEach(() => {
        posted.length = 0;
        stuck = false;
    });

    it('replays until every trade is priced by Deriv, asking each price once', async () => {
        const send = jest.fn(async (request: Record<string, unknown>) => ({
            proposal: { payout: PAYOUTS[Number(request.amount)], ask_price: request.amount },
        }));
        const progress: string[] = [];
        const outcome = await runPastTicksTest({
            code: MARTINGALE,
            symbol: 'R_25',
            currency: 'USD',
            decimals: 2,
            balance: 100,
            send,
            ticks: ticksOf([0, 1, 2, 9, 9, 9, 9, 9]),
            onProgress: p => progress.push(p.step),
        });
        if (outcome.status !== 'done') throw new Error(JSON.stringify(outcome));
        // The first run stops after three trades; the next runs start again at 1 (Reset + Run) and win on the 9s.
        expect(outcome.result.trades.map(({ run, stake, profit }) => [run, stake, profit])).toEqual([
            [0, 1, -1],
            [0, 2, -2],
            [0, 4, 3.81],
            [1, 1, 0.95],
            [1, 1, 0.95],
            [1, 1, 0.95],
        ]);
        // First pass at estimated prices finds 1, 2 and 4; the second, at Deriv's, needs nothing new.
        expect(send).toHaveBeenCalledTimes(3);
        expect(posted).toHaveLength(2);
        expect(Object.keys(outcome.prices).sort()).toEqual(
            [1, 2, 4].map(amount => priceKey('DIGITOVER', options(amount))).sort()
        );
        expect(progress).toEqual(['replay', 'prices', 'replay']);
        expect(outcome.ticks.count).toBe(TICK_LIST_SIZE - 1 + 8);
    });

    it('never sends the bot anything it could use to reach the account', async () => {
        const send = jest.fn(async () => ({ proposal: { payout: 1.95, ask_price: 1 } }));
        await runPastTicksTest({
            code: MARTINGALE,
            symbol: 'R_25',
            currency: 'USD',
            decimals: 2,
            balance: 100,
            send,
            ticks: ticksOf([9, 9, 9, 9]),
        });
        expect(Object.keys(posted[0]).sort()).toEqual(
            ['balance', 'code', 'currency', 'decimals', 'epochs', 'pip', 'prices', 'quotes', 'seed', 'symbol'].sort()
        );
    });

    it('refuses code that loads other code', async () => {
        const outcome = await runPastTicksTest({
            code: `import('https://example.com/x.js');${MARTINGALE}`,
            symbol: 'R_25',
            currency: 'USD',
            decimals: 2,
            balance: 0,
            send: jest.fn(),
            ticks: ticksOf([1]),
        });
        expect(outcome).toEqual({ status: 'unsupported', feature: 'code that loads other code' });
        expect(posted).toHaveLength(0);
    });

    it('stops at the first price Deriv refuses, as the bot would', async () => {
        const send = jest.fn(async () => ({
            error: { code: 'ContractBuyValidationError', message: 'Barrier is out of range.' },
        }));
        const outcome = await runPastTicksTest({
            code: MARTINGALE,
            symbol: 'R_25',
            currency: 'USD',
            decimals: 2,
            balance: 0,
            send,
            ticks: ticksOf([1, 2, 3]),
        });
        if (outcome.status !== 'done') throw new Error(JSON.stringify(outcome));
        expect(outcome.result.error?.message).toBe('Barrier is out of range.');
        expect(outcome.result.trades).toEqual([]);
    });

    it('can be cancelled while it replays', async () => {
        stuck = true;
        const controller = new AbortController();
        const running = runPastTicksTest({
            code: MARTINGALE,
            symbol: 'R_25',
            currency: 'USD',
            decimals: 2,
            balance: 0,
            send: jest.fn(),
            ticks: ticksOf([1, 2, 3]),
            signal: controller.signal,
        });
        await new Promise(resolve => setTimeout(resolve, 10));
        controller.abort();
        await expect(running).resolves.toEqual({ status: 'cancelled' });
    });
});
