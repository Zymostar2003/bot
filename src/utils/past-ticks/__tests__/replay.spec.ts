import fs from 'fs';
import path from 'path';
import { detailsTime, priceKey, replayBot, TICK_LIST_SIZE, TPrice, TReplayInput, TTradeOptions } from '../replay';

jest.mock('@/components/shared', () => ({
    getRoundedNumber: (value: number) => Number(Number(value).toFixed(2)),
    formatTime: jest.requireActual('@/components/shared/utils/date/date-time').formatTime,
    isEmptyObject: (value: unknown) => !value || (typeof value === 'object' && Object.keys(value).length === 0),
}));

// The program DBot.generateCode() wraps every bot's blocks in (scratch/dbot.js), as Run gets it.
const WRAPPER_LOOP = `
BinaryBotPrivateRun(BinaryBotPrivateInit);
while (true) {
    BinaryBotPrivateTickAnalysis();
    BinaryBotPrivateRun(BinaryBotPrivateStart);
    if (!BinaryBotPrivateHasCalledTradeOptions) {
        sleep(1);
        continue;
    }
    while (watch('before')) {
        BinaryBotPrivateTickAnalysis();
        BinaryBotPrivateRun(BinaryBotPrivateBeforePurchase);
    }
    while (watch('during')) {
        BinaryBotPrivateTickAnalysis();
        BinaryBotPrivateRun(BinaryBotPrivateDuringPurchase);
    }
    BinaryBotPrivateTickAnalysis();
    if (!BinaryBotPrivateRun(BinaryBotPrivateAfterPurchase)) {
        break;
    }
}`;

const wrap = (blocks: string) => `
var BinaryBotPrivateInit, BinaryBotPrivateStart, BinaryBotPrivateBeforePurchase, BinaryBotPrivateDuringPurchase,
    BinaryBotPrivateAfterPurchase, BinaryBotPrivateLastTickTime;
var BinaryBotPrivateTickAnalysisList = [];
var BinaryBotPrivateHasCalledTradeOptions = false;
function BinaryBotPrivateRun(f, arg) { if (f) return f(arg); return false; }
function BinaryBotPrivateTickAnalysis() {
    var currentTickTime = Bot.getLastTick(true).epoch;
    if (currentTickTime === BinaryBotPrivateLastTickTime) return;
    BinaryBotPrivateLastTickTime = currentTickTime;
    for (var i = 0; i < BinaryBotPrivateTickAnalysisList.length; i++) BinaryBotPrivateRun(BinaryBotPrivateTickAnalysisList[i]);
}
var BinaryBotPrivateLimitations = {};
${blocks}
${WRAPPER_LOOP}`;

// A bot in the shape Bot Builder generates: Trade parameters (Init + Start), Before and After Purchase.
const bot = ({
    init = '',
    options = {},
    before = "Bot.purchase('DIGITOVER');",
    after = 'return true;',
    symbol = 'R_25',
}: {
    init?: string;
    options?: Record<string, string | number>;
    before?: string;
    after?: string;
    symbol?: string;
}) => {
    const trade = {
        duration: 1,
        duration_unit: "'t'",
        currency: "'USD'",
        amount: 1,
        prediction: 4,
        basis: "'stake'",
        ...options,
    };
    return wrap(`
var Stake = 1, Trades = 0, Seen = [];
BinaryBotPrivateInit = function BinaryBotPrivateInit() {
    Bot.init('', { symbol: '${symbol}', contractTypes: ['DIGITOVER'] });
    ${init}
};
BinaryBotPrivateStart = function BinaryBotPrivateStart() {
    BinaryBotPrivateHasCalledTradeOptions = false;
    Bot.start({ limitations: BinaryBotPrivateLimitations, duration: ${trade.duration}, duration_unit: ${trade.duration_unit},
        currency: ${trade.currency}, amount: +(Number(${trade.amount}).toFixed(2)), prediction: ${trade.prediction},
        barrierOffset: undefined, secondBarrierOffset: undefined, basis: ${trade.basis} });
    BinaryBotPrivateHasCalledTradeOptions = true;
};
BinaryBotPrivateBeforePurchase = function BinaryBotPrivateBeforePurchase() { ${before} };
BinaryBotPrivateAfterPurchase = function BinaryBotPrivateAfterPurchase() { Trades++; ${after} };`);
};

const START = 1_700_000_000;
// Ticks two seconds apart whose last digits are `digits` (two decimals: 100.0d, 100.1d, …), after a full tick list of
// history (digit 0) so the bot's first Before Purchase pass is on the first tick of `digits`.
const ticksOf = (
    digits: number[],
    { history = TICK_LIST_SIZE - 1, quotes }: { history?: number; quotes?: number[] } = {}
) => {
    const all = [...new Array(history).fill(0), ...digits];
    return {
        epochs: all.map((_, k) => START + 2 * k),
        quotes: quotes
            ? [...new Array(history).fill(100), ...quotes]
            : all.map((digit, k) => 100 + (k % 10) / 10 + digit / 100),
    };
};
const at = (k: number) => START + 2 * (TICK_LIST_SIZE - 1 + k);

const options = (over: Partial<TTradeOptions> = {}): TTradeOptions => ({
    amount: 1,
    basis: 'stake',
    currency: 'USD',
    duration: 1,
    duration_unit: 't',
    prediction: 4,
    symbol: 'R_25',
    ...over,
});
const OVER_4: Record<string, TPrice> = {
    [priceKey('DIGITOVER', options())]: { payout: 1.95, ask_price: 1 },
    [priceKey('DIGITOVER', options({ amount: 2 }))]: { payout: 3.91, ask_price: 2 },
    [priceKey('DIGITOVER', options({ amount: 4 }))]: { payout: 7.81, ask_price: 4 },
};

// What a bot handed REPLAY_CAPTURE (a global its code can see), to check what it read.
let captured: unknown;
(globalThis as unknown as { REPLAY_CAPTURE: (value: unknown) => void }).REPLAY_CAPTURE = value => {
    captured = value;
};
beforeEach(() => {
    captured = undefined;
});

const replay = (code: string, ticks: { epochs: number[]; quotes: number[] }, extra: Partial<TReplayInput> = {}) =>
    replayBot({
        code,
        symbol: 'R_25',
        pip: 2,
        currency: 'USD',
        decimals: 2,
        balance: 1000,
        prices: OVER_4,
        ...ticks,
        ...extra,
    });
const done = (result: ReturnType<typeof replayBot>) => {
    if (result.status !== 'done') throw new Error(`replay ${result.status}: ${JSON.stringify(result)}`);
    return result;
};

describe('past-ticks replay', () => {
    it('runs the same loop as DBot.generateCode()', () => {
        const dbot = fs.readFileSync(path.join(__dirname, '../../../external/bot-skeleton/scratch/dbot.js'), 'utf8');
        const squash = (text: string) => text.replace(/\s+/g, '');
        expect(squash(dbot)).toContain(squash(WRAPPER_LOOP));
    });

    it('buys on the latest tick, settles a 1-tick digit contract on the next tick and decides again on that tick', () => {
        const { trades } = done(replay(bot({ after: 'return Trades < 3;' }), ticksOf([3, 7, 2, 9, 1])));
        expect(
            trades.map(({ time, exit_time, exit_digit, won, profit }) => ({ time, exit_time, exit_digit, won, profit }))
        ).toEqual([
            { time: at(0), exit_time: at(1), exit_digit: 7, won: true, profit: 0.95 },
            { time: at(1), exit_time: at(2), exit_digit: 2, won: false, profit: -1 },
            { time: at(2), exit_time: at(3), exit_digit: 9, won: true, profit: 0.95 },
        ]);
    });

    it('runs later Before Purchase passes once per new tick', () => {
        // Buys on its third pass of a run: the first is on the latest tick, then one per tick.
        const code = bot({
            init: 'Passes = 0;',
            before: "Passes++; if (Passes === 3) Bot.purchase('DIGITOVER');",
            after: 'return false;',
        });
        const { trades } = done(replay(`var Passes;${code}`, ticksOf([1, 1, 8, 8, 8])));
        expect(trades[0]).toMatchObject({ time: at(2), exit_time: at(3) });
    });

    it('settles an N-tick digit contract on the N-th tick after the buy', () => {
        const code = bot({ options: { duration: 3 }, after: 'return false;' });
        const prices = { [priceKey('DIGITOVER', options({ duration: 3 }))]: { payout: 1.95, ask_price: 1 } };
        const { trades } = done(replay(code, ticksOf([0, 9, 9, 2, 9]), { prices }));
        expect(trades[0]).toMatchObject({ time: at(0), exit_time: at(3), exit_digit: 2, won: false });
    });

    it('settles Rise/Fall on the tick `duration` ticks after its entry tick, a tie losing plain Rise', () => {
        const quotes = [100, 101, 103, 101, 100, 99];
        const run = (type: string) => {
            const code = bot({
                before: `Bot.purchase('${type}');`,
                options: { duration: 2, prediction: 'undefined' },
                after: 'return false;',
            });
            const prices = {
                [priceKey(type, options({ duration: 2, prediction: undefined }))]: { payout: 1.9, ask_price: 1 },
            };
            return done(
                replay(
                    code,
                    ticksOf(
                        quotes.map(() => 0),
                        { quotes }
                    ),
                    { prices }
                )
            ).trades[0];
        };
        // Bought on 100: entry 101 (next tick), exit two ticks later 101.
        expect(run('CALL')).toMatchObject({ time: at(0), exit_time: at(3), won: false, profit: -1 });
        expect(run('CALLE')).toMatchObject({ won: true, profit: 0.9 });
        expect(run('PUT')).toMatchObject({ won: false });
    });

    it('over more than 3 ticks, wins on the exit against the entry even when the last tick goes against it', () => {
        // Bought on the first tick: entry is the next tick (100.00), exit 5 ticks after it.
        const run = (type: string, quotes: number[]) => {
            const code = bot({
                before: `Bot.purchase('${type}');`,
                options: { duration: 5, prediction: 'undefined' },
                after: 'return false;',
            });
            const prices = {
                [priceKey(type, options({ duration: 5, prediction: undefined }))]: { payout: 1.9, ask_price: 1 },
            };
            return done(
                replay(
                    code,
                    ticksOf(
                        quotes.map(() => 0),
                        { quotes }
                    ),
                    { prices }
                )
            ).trades[0];
        };
        // Rise: up to 100.80, then the last tick drops to 100.40, still above the entry 100.00.
        expect(run('CALL', [99.9, 100.0, 100.3, 100.5, 100.6, 100.8, 100.4])).toMatchObject({
            exit_time: at(6),
            won: true,
            profit: 0.9,
        });
        // Fall: down to 99.20, then the last tick bounces to 99.60, still below the entry.
        expect(run('PUT', [100.1, 100.0, 99.7, 99.5, 99.4, 99.2, 99.6])).toMatchObject({ won: true, profit: 0.9 });
        // A last tick with the trade but an exit on the wrong side of the entry loses.
        expect(run('CALL', [99.9, 100.0, 99.6, 99.4, 99.3, 99.5, 99.8])).toMatchObject({ won: false, profit: -1 });
    });

    it('reads a pair as one result and counts both contracts', () => {
        const code = bot({
            before: "Bot.purchasePair('DIGITOVER', 5, 'DIGITUNDER', 4);",
            after: "REPLAY_CAPTURE([Bot.isResult('win'), Bot.getTotalRuns(), Bot.getTotalProfit(false)]); return false;",
        });
        const prices = {
            [priceKey('DIGITOVER', options({ prediction: 5 }))]: { payout: 2.43, ask_price: 1 },
            [priceKey('DIGITUNDER', options({ prediction: 4 }))]: { payout: 2.43, ask_price: 1 },
        };
        const { trades } = done(replay(code, ticksOf([0, 7]), { prices }));
        expect(trades[0]).toMatchObject({ contract_type: 'DIGITOVER + DIGITUNDER', stake: 2, profit: 0.43, won: true });
        expect(trades[0].legs.map(leg => leg.profit)).toEqual([1.43, -1]);
        expect(captured).toEqual([true, 2, 0.43]);
    });

    it('stops a run when the bot stops itself and starts the next one on the next tick with fresh statistics', () => {
        const code = bot({
            after: 'if (Bot.getTotalProfit(false) >= 1.5) { alert("Take profit"); return false; } return true;',
        });
        const { runs, trades } = done(replay(code, ticksOf([1, 8, 9, 5, 7, 6, 8, 1])));
        // Run 1 wins twice (0.95 + 0.95 = 1.90) and stops on the second exit tick; run 2 starts on the next tick.
        expect(runs[0]).toMatchObject({
            start: at(0),
            end: at(2),
            trades: 2,
            profit: 1.9,
            ended: 'stopped',
            note: 'Take profit',
        });
        expect(runs[1].start).toBe(at(3));
        expect(trades[2]).toMatchObject({ run: 1, time: at(3) });
        expect(runs[runs.length - 1].ended).toBe('cut_off');
    });

    it('lists the prices it had to estimate, and replays exactly once they are known', () => {
        const martingale = bot({
            options: { amount: 'Stake' },
            after: "if (Bot.isResult('win')) { Stake = 1; } else { Stake = Stake * 2; } return Trades < 3;",
        });
        const first = done(replay(martingale, ticksOf([0, 1, 2, 9]), { prices: {} }));
        expect(first.missing.map(({ trade_options }) => trade_options.amount).sort()).toEqual([1, 2, 4]);
        expect(first.missing[0]).toMatchObject({ contract_type: 'DIGITOVER', trade_options: options() });
        const exact = done(replay(martingale, ticksOf([0, 1, 2, 9])));
        expect(exact.missing).toEqual([]);
        expect(exact.trades.map(({ stake, profit }) => [stake, profit])).toEqual([
            [1, -1],
            [2, -2],
            [4, 3.81],
        ]);
    });

    it('stops with the bot when Deriv refuses its trade', () => {
        const prices = { [priceKey('DIGITOVER', options())]: { error: 'Stake is below the minimum.' } };
        const result = done(replay(bot({}), ticksOf([1, 2, 3]), { prices }));
        expect(result.error).toEqual({ message: 'Stake is below the minimum.', time: at(0) });
        expect(result.trades).toEqual([]);
        expect(result.runs).toHaveLength(1);
    });

    it("stops at the bot's own error, like Run", () => {
        const result = done(replay(bot({ before: 'undefinedFunction();' }), ticksOf([1, 2, 3])));
        expect(result.runs[0].ended).toBe('error');
        expect(result.error?.message).toMatch(/undefinedFunction/);
    });

    it('refuses what it cannot replay as the engine does', () => {
        const status = (code: string) => replay(code, ticksOf([1, 2, 3]));
        expect(status(bot({ before: 'Bot.getOhlc({ granularity: 60 });' }))).toEqual({
            status: 'unsupported',
            feature: 'candles',
        });
        expect(status(bot({ options: { duration_unit: "'s'" } }))).toEqual({
            status: 'unsupported',
            feature: 'contracts measured in time instead of ticks',
        });
        expect(status(bot({ symbol: 'R_50' }))).toEqual({ status: 'unsupported', feature: 'a market other than R_25' });
        expect(status(bot({ before: "Bot.purchase('MULTUP');" }))).toEqual({
            status: 'unsupported',
            feature: 'MULTUP contracts',
        });
        expect(status(bot({ before: 'prompt("Stake?");' }))).toMatchObject({ status: 'unsupported' });
    });

    it('lets ticks pass during sleep, then waits for the next one', () => {
        // Sleeps 4 s (two ticks) on its first pass, then buys on the next pass: the tick after those two.
        const code = `var Slept;${bot({ before: "if (!Slept) { Slept = true; sleep(4); } else { Bot.purchase('DIGITOVER'); }", after: 'return false;' })}`;
        const { trades } = done(replay(code, ticksOf([1, 2, 3, 4, 5])));
        expect(trades[0].time).toBe(at(3));
    });

    it('repeats Math.random exactly from one pass to the next', () => {
        const code = bot({
            before: "if (Math.random() < 0.3) Bot.purchase('DIGITOVER');",
            after: 'return Trades < 5;',
        });
        const ticks = ticksOf(new Array(60).fill(0).map((_, k) => k % 10));
        const times = () => done(replay(code, ticks, { max_runs: 1 })).trades.map(trade => trade.time);
        expect(times()).toEqual(times());
        expect(times()).toHaveLength(5);
    });

    it('gives Contract details as the engine does (createDetails)', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { createDetails } = require('@/external/bot-skeleton/services/tradeEngine/utils/helpers');
        const read = new Array(11)
            .fill(0)
            .map((_, k) => `Bot.readDetails(${k + 1})`)
            .join(', ');
        const ticks = ticksOf([3, 7]);
        done(replay(bot({ after: `REPLAY_CAPTURE([${read}]); return false;` }), ticks));
        // Bought on the first tick, settled on the next one: Deriv's entry and exit tick of a 1-tick digit contract.
        const exit = TICK_LIST_SIZE;
        expect(captured).toEqual(
            createDetails({
                transaction_ids: { buy: 1 },
                buy_price: 1,
                sell_price: 1.95,
                currency: 'USD',
                contract_type: 'DIGITOVER',
                entry_tick_time: ticks.epochs[exit],
                entry_tick: ticks.quotes[exit],
                exit_tick_time: ticks.epochs[exit],
                exit_tick: ticks.quotes[exit],
                barrier: 4,
            })
        );
    });

    it('formats contract times as createDetails does', () => {
        const { formatTime } = jest.requireActual('@/components/shared/utils/date/date-time');
        [START, START + 59, 1767225599, 1766448000].forEach(epoch => {
            expect(detailsTime(epoch)).toBe(formatTime(parseInt(`${epoch}000`), 'HH:mm:ss'));
        });
    });
});
