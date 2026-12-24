import { isRiseFallContract, riseFallOutcome } from '@/utils/rise-fall/settlement';

// The past-ticks test replays a bot's own program, the code DBot.generateCode() gives Run, on recorded ticks.
// Instead of Deriv and the trade engine, the program talks to this stand-in, which keeps the engine's rules:
//  - watch('before') / watch('during') (trade/watch-scope.js): the first pass of a scope runs on the latest tick,
//    later passes on each new tick, and leaving a scope ends its loop at once.
//  - Bot.purchase / Bot.purchasePair (Purchase.js, PurchasePair.js): one buy per Before Purchase scope, with the
//    stake and prediction of the bot's trade options; a pair is read as one result, its combined profit.
//  - Settlement: a digit contract bought on tick t settles on the last digit of tick t + duration (on a 1-tick
//    contract Deriv's entry and exit tick are the same, t + 1). Rise/Fall enters on t + 1 and exits `duration`
//    ticks later (utils/rise-fall/settlement.ts). Each payout is Deriv's real price for that stake.
//  - Totals (Total.js): each contract's profit rounded to the currency, total profit and runs since the last Reset.
// When the program stops (After Purchase returns false), the test starts it again on the next tick with fresh
// statistics, as if Reset and then Run were pressed straight away.
// Whatever the stand-in can't do as the engine does (candles, indicators, time-based durations, another market…)
// makes the test refuse the bot instead of guessing.

/** The bot's tick list holds this many ticks, as the engine's (ticks_service.js asks for 1000 and keeps 1000). */
export const TICK_LIST_SIZE = 1000;

export type TTradeOptions = {
    amount: number;
    basis: string;
    currency: string;
    duration: number;
    duration_unit: string;
    prediction?: number;
    barrierOffset?: string | number;
    secondBarrierOffset?: string | number;
    symbol: string;
};

/** A contract the replay needs Deriv's price for: its type and the trade options it is bought with. */
export type TPriceRequest = { contract_type: string; trade_options: TTradeOptions };

/** Deriv's price for a contract (from a proposal), or the reason Deriv refused it. */
export type TPrice = { payout: number; ask_price: number } | { error: string };

export type TReplayInput = {
    /** The program Run would run (DBot.generateCode()), its account token removed. */
    code: string;
    symbol: string;
    /** Decimal places of the market's prices (pip size). */
    pip: number;
    currency: string;
    /** Decimal places of the account currency, for rounding profits as Total.js does. */
    decimals: number;
    /** The account balance when the test starts (Bot.getBalance). */
    balance: number;
    /** The recorded ticks, oldest first. */
    epochs: ArrayLike<number>;
    quotes: ArrayLike<number>;
    /** Deriv's prices found so far, by priceKey. */
    prices: Record<string, TPrice>;
    /** Seed for Math.random inside the bot, so every pass of the same test makes the same choices. */
    seed?: number;
    max_trades?: number;
    max_runs?: number;
};

export type TReplayLeg = {
    contract_type: string;
    barrier?: number | string;
    stake: number;
    /** What the contract paid: its payout when it won, 0 when it lost. */
    sell_price: number;
    profit: number;
};

export type TReplayTrade = {
    run: number;
    /** Epoch of the tick the bot bought on, and of the tick the contract settled on. */
    time: number;
    exit_time: number;
    /** e.g. DIGITOVER, or 'DIGITOVER + DIGITUNDER' for a pair. */
    contract_type: string;
    barrier?: number | string;
    stake: number;
    profit: number;
    /** As the bot's "Result is Win" reads it: a profit of zero or more (a pair can break even). */
    won: boolean;
    /** Last digit of the exit tick (digit contracts). */
    exit_digit?: number;
    legs: TReplayLeg[];
};

export type TReplayRun = {
    /** Epoch of the tick the run started on, and of its last tick. */
    start: number;
    end: number;
    trades: number;
    profit: number;
    /** stopped: the bot stopped itself; cut_off: the recorded ticks ran out first; error: the bot hit an error. */
    ended: 'stopped' | 'cut_off' | 'error';
    /** What the bot showed when it stopped (its alert), if anything. */
    note?: string;
};

export type TReplayResult =
    | {
          status: 'done';
          trades: TReplayTrade[];
          runs: TReplayRun[];
          /** The bot's own error, if it hit one: the test stops there, as the bot would. */
          error?: { message: string; time: number };
          /** Prices the replay had to estimate. When any are listed, fetch them and replay again. */
          missing: TPriceRequest[];
          /** Epochs of the first and last tick the bot could trade on. */
          first_time: number;
          last_time: number;
      }
    | { status: 'unsupported'; feature: string };

/** What the replay worker hands back: the replay's result, or why the replay couldn't run. */
export type TWorkerResult = TReplayResult | { status: 'failed'; message: string };

/** Same key on both sides (the worker asks, the page fetches): one price per contract type and trade options. */
export const priceKey = (contract_type: string, options: TTradeOptions) =>
    JSON.stringify([
        contract_type,
        options.symbol,
        Number(options.amount),
        options.basis,
        options.currency,
        Number(options.duration),
        options.duration_unit,
        options.prediction ?? null,
        options.barrierOffset ?? null,
        options.secondBarrierOffset ?? null,
    ]);

const DIGIT_WINS: Record<string, (digit: number, barrier: number) => boolean> = {
    DIGITOVER: (digit, barrier) => digit > barrier,
    DIGITUNDER: (digit, barrier) => digit < barrier,
    DIGITMATCH: (digit, barrier) => digit === barrier,
    DIGITDIFF: (digit, barrier) => digit !== barrier,
    DIGITEVEN: digit => digit % 2 === 0,
    DIGITODD: digit => digit % 2 === 1,
};
const isDigitContract = (contract_type: string) => Object.prototype.hasOwnProperty.call(DIGIT_WINS, contract_type);

/** The chance a digit contract wins on a fair digit, for a stand-in price until Deriv's is known. */
const digitWinChance = (contract_type: string, barrier: number) => {
    let wins = 0;
    for (let digit = 0; digit <= 9; digit++) if (DIGIT_WINS[contract_type](digit, barrier)) wins++;
    return wins / 10;
};

/** createDetails (tradeEngine/utils/helpers.js) formats `${epoch}000` with moment.unix(…).utc(): the time of day
 * of that many seconds. The replay keeps that, so "Contract details" read the same as in a real run. */
export const detailsTime = (epoch: number) => {
    const seconds = Number(`${epoch}000`);
    const day = ((seconds % 86400) + 86400) % 86400;
    const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
    return `${pad(day / 3600)}:${pad((day % 3600) / 60)}:${pad(day % 60)}`;
};

/** A small, fast PRNG (mulberry32), so Math.random inside the bot repeats exactly between passes. */
const seededRandom = (seed: number) => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

class EndOfTicks {}
class StopRun {}
class Unsupported {
    constructor(public feature: string) {}
}

type TOpenContract = {
    legs: (TReplayLeg & { won: boolean })[];
    buy_index: number;
    entry_index: number;
    exit_index: number;
};

type TContractDetails = {
    transaction_id: number;
    buy_price: number;
    sell_price: number;
    contract_type: string;
    entry_tick_time: number;
    entry_tick: number;
    exit_tick_time: number;
    exit_tick: number;
    barrier?: number | string;
};

/** The functions the engine gives a bot (Interface/*.js) that the replay can't do as the engine does. */
const UNSUPPORTED_BOT_FUNCTIONS: Record<string, string> = {
    getOhlc: 'candles',
    getOhlcFromEnd: 'candles',
    isCandleBlack: 'candles',
    candleValues: 'candles',
    candleField: 'candles',
    getDelayTickValue: 'accumulator statistics',
    getCurrentStat: 'accumulator statistics',
    getStatList: 'accumulator statistics',
    sma: 'indicators',
    smaArray: 'indicators',
    ema: 'indicators',
    emaArray: 'indicators',
    bb: 'indicators',
    bbArray: 'indicators',
    rsi: 'indicators',
    rsiArray: 'indicators',
    macdArray: 'indicators',
    dateTimeStringToTimestamp: 'date and time blocks',
};

export const replayBot = (input: TReplayInput): TReplayResult => {
    const { symbol, pip, currency, decimals } = input;
    const epochs = Float64Array.from(input.epochs);
    const quotes = Float64Array.from(input.quotes);
    const count = Math.min(epochs.length, quotes.length);
    const digits = new Uint8Array(count);
    for (let k = 0; k < count; k++) digits[k] = Number(quotes[k].toFixed(pip).slice(-1));
    const max_trades = input.max_trades ?? 300000;
    const max_runs = input.max_runs ?? 100000;
    const round = (value: number) => Number(Number(value).toFixed(decimals));
    const first_index = TICK_LIST_SIZE - 1;
    if (count <= first_index + 1) return { status: 'unsupported', feature: 'fewer ticks than the bot needs' };

    let program: (...args: unknown[]) => unknown;
    try {
        // The bot's program, as Run gets it, with the engine's globals as parameters (utils/interpreter.js).
        // eslint-disable-next-line no-new-func
        program = new Function(
            'Bot',
            'watch',
            'sleep',
            'alert',
            'prompt',
            'console',
            'window',
            'getPurchaseReference',
            'Math',
            input.code
        ) as (...args: unknown[]) => unknown;
    } catch (e) {
        return { status: 'unsupported', feature: `code it can't read (${(e as Error)?.message ?? e})` };
    }

    const trades: TReplayTrade[] = [];
    const runs: TReplayRun[] = [];
    const missing = new Map<string, TPriceRequest>();
    let error: { message: string; time: number } | undefined;
    let balance = Number(input.balance) || 0;
    let transaction_id = 0;
    let i = first_index;

    const advance = () => {
        if (i + 1 >= count) throw new EndOfTicks();
        i++;
    };

    // One run of the bot, from Run to its stop.
    let scope: 'STOP' | 'BEFORE' | 'DURING' = 'STOP';
    let entry = 0;
    let passed_before = -1;
    let passed_during = -1;
    let initialized = false;
    let trade_options: TTradeOptions | null = null;
    let open: TOpenContract | null = null;
    let last_contract: TContractDetails | null = null;
    let total_profit = 0;
    let total_runs = 0;
    let run_trades = 0;
    let run_profit = 0;
    let note: string | undefined;

    const resetRun = () => {
        scope = 'STOP';
        entry = 0;
        passed_before = -1;
        passed_during = -1;
        initialized = false;
        trade_options = null;
        open = null;
        last_contract = null;
        total_profit = 0;
        total_runs = 0;
        run_trades = 0;
        run_profit = 0;
        note = undefined;
    };

    const price = (contract_type: string, options: TTradeOptions): { payout: number; ask_price: number } => {
        const key = priceKey(contract_type, options);
        const known = input.prices[key];
        if (known && 'error' in known) throw new Error(known.error);
        if (known) return known;
        if (!missing.has(key)) missing.set(key, { contract_type, trade_options: { ...options } });
        // A stand-in until Deriv's price is in: the replay is run again with it before anything is shown.
        const chance = isDigitContract(contract_type) ? digitWinChance(contract_type, Number(options.prediction)) : 0.5;
        const fair = chance > 0 ? 1 / chance : 1;
        const amount = Number(options.amount);
        return options.basis === 'payout'
            ? { payout: amount, ask_price: round(amount / fair) }
            : { payout: round(amount * fair * 0.95), ask_price: amount };
    };

    const checkContract = (contract_type: string, options: TTradeOptions) => {
        if (options.duration_unit !== 't') throw new Unsupported('contracts measured in time instead of ticks');
        if (!isDigitContract(contract_type) && !isRiseFallContract(contract_type))
            throw new Unsupported(`${contract_type} contracts`);
        const duration = Number(options.duration);
        if (!Number.isInteger(duration) || duration < 1) throw new Unsupported(`a duration of ${options.duration}`);
        if (isRiseFallContract(contract_type) && options.barrierOffset !== undefined)
            throw new Unsupported('Higher/Lower barriers');
    };

    const buy = (legs: { contract_type: string; prediction?: unknown }[]) => {
        const options = trade_options as TTradeOptions;
        const has_prediction = options.prediction !== undefined;
        const bought: TOpenContract['legs'] = [];
        let refusal: Error | undefined;
        legs.forEach(({ contract_type, prediction }) => {
            const own = has_prediction && prediction !== undefined && prediction !== null && prediction !== '';
            const leg_options = own ? { ...options, prediction: Number(prediction) } : options;
            checkContract(contract_type, leg_options);
            try {
                const { payout, ask_price } = price(contract_type, leg_options);
                const stake = options.basis === 'payout' ? Number(ask_price) : Number(options.amount);
                bought.push({
                    contract_type,
                    barrier: leg_options.prediction ?? leg_options.barrierOffset,
                    stake,
                    sell_price: Number(payout), // until it settles
                    profit: 0,
                    won: false,
                });
            } catch (e) {
                if (e instanceof Unsupported) throw e;
                refusal = refusal ?? (e as Error);
            }
        });
        // As the engine: nothing bought stops the bot on Deriv's error; one of a pair bought goes on with that one.
        if (!bought.length) throw refusal;
        const duration = Number(options.duration);
        const is_digit = isDigitContract(bought[0].contract_type);
        const entry_index = i + 1;
        open = {
            legs: bought,
            buy_index: i,
            entry_index,
            exit_index: is_digit ? i + duration : entry_index + duration,
        };
        bought.forEach(leg => {
            balance = round(balance - leg.stake);
            total_runs++;
        });
        scope = 'DURING';
        entry++;
    };

    const settle = () => {
        const contract = open as TOpenContract;
        const exit = contract.exit_index;
        contract.legs.forEach(leg => {
            const won = isDigitContract(leg.contract_type)
                ? DIGIT_WINS[leg.contract_type](digits[exit], Number(leg.barrier))
                : riseFallOutcome(leg.contract_type, quotes[contract.entry_index], quotes[exit], pip) === 'won';
            leg.won = won;
            leg.sell_price = won ? leg.sell_price : 0;
            leg.profit = round(leg.sell_price - leg.stake);
            total_profit = round(total_profit + leg.profit);
            balance = round(balance + leg.sell_price);
        });
        const buy_price = round(contract.legs.reduce((sum, leg) => sum + leg.stake, 0));
        const sell_price = round(contract.legs.reduce((sum, leg) => sum + leg.sell_price, 0));
        const profit = round(sell_price - buy_price);
        const [first] = contract.legs;
        const is_digit = isDigitContract(first.contract_type);
        last_contract = {
            transaction_id: ++transaction_id,
            buy_price,
            sell_price,
            contract_type: contract.legs.map(leg => leg.contract_type).join(' + '),
            // Deriv's entry tick: the first tick after the buy, for digit and Rise/Fall contracts alike.
            entry_tick_time: epochs[contract.entry_index],
            entry_tick: quotes[contract.entry_index],
            exit_tick_time: epochs[exit],
            exit_tick: quotes[exit],
            barrier: first.barrier,
        };
        trades.push({
            run: runs.length,
            time: epochs[contract.buy_index],
            exit_time: epochs[exit],
            contract_type: last_contract.contract_type,
            barrier: first.barrier,
            stake: buy_price,
            profit,
            won: profit >= 0,
            exit_digit: is_digit ? digits[exit] : undefined,
            legs: contract.legs.map(({ contract_type, barrier, stake, sell_price, profit: leg_profit }) => ({
                contract_type,
                barrier,
                stake,
                sell_price,
                profit: leg_profit,
            })),
        });
        run_trades++;
        run_profit = round(run_profit + profit);
        open = null;
        scope = 'STOP';
        if (trades.length >= max_trades) throw new EndOfTicks();
    };

    const details = () => {
        const contract = last_contract;
        if (!contract) return [];
        const profit = round(contract.sell_price - contract.buy_price);
        return [
            contract.transaction_id,
            +contract.buy_price,
            +contract.sell_price,
            profit,
            contract.contract_type,
            detailsTime(contract.entry_tick_time),
            +contract.entry_tick,
            detailsTime(contract.exit_tick_time),
            +contract.exit_tick,
            +(contract.barrier ? contract.barrier : 0),
            profit < 0 ? 'loss' : 'win',
        ];
    };

    const tickList = () => Array.from(quotes.subarray(i - TICK_LIST_SIZE + 1, i + 1));

    const watch = (name: string) => {
        if (name === 'before') {
            if (scope === 'DURING') return false;
            if (scope === 'BEFORE' && passed_before !== entry) {
                passed_before = entry;
                return true;
            }
            advance();
            return true;
        }
        if (scope === 'STOP') return false;
        if (scope === 'DURING' && passed_during !== entry) {
            passed_during = entry;
            return true;
        }
        advance();
        // The contract ends on its exit tick; that tick's pass still runs (OpenContract.js), the next one leaves.
        if (open && i >= open.exit_index) settle();
        return true;
    };

    // Interface/index.js: sleep(seconds = 1). Ticks that come in meanwhile join the tick list; the next watch still
    // waits for a tick after them.
    const sleep = (seconds?: unknown) => {
        const target = epochs[i] + (seconds === undefined ? 1 : Number(seconds) || 0);
        while (epochs[i] < target) {
            if (i + 1 >= count) throw new EndOfTicks();
            if (epochs[i + 1] > target) break;
            i++;
        }
    };

    const formatBalance = () => {
        const [whole, fraction] = Math.abs(balance).toFixed(decimals).split('.');
        const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return `${balance < 0 ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''} ${currency}`;
    };

    const bot_functions: Record<string, (...args: never[]) => unknown> = {
        init: (_token: unknown, options: { symbol?: string }) => {
            if (options?.symbol !== symbol) throw new Unsupported(`a market other than ${symbol}`);
            initialized = true;
        },
        start: (options: TTradeOptions) => {
            if (!initialized) throw new Error('Bot.init is not called');
            trade_options = { ...options, symbol };
            scope = 'BEFORE';
            entry++;
        },
        stop: () => {
            throw new StopRun();
        },
        purchase: (contract_type: string) => {
            if (scope !== 'BEFORE') return undefined;
            buy([{ contract_type }]);
            return undefined;
        },
        purchasePair: (
            first_type: string,
            first_prediction: unknown,
            second_type: string,
            second_prediction: unknown
        ) => {
            if (scope !== 'BEFORE') return undefined;
            if (!first_type || !second_type) throw new Error('Choose the two contract types to buy at the same time.');
            buy([
                { contract_type: first_type, prediction: first_prediction },
                { contract_type: second_type, prediction: second_prediction },
            ]);
            return undefined;
        },
        getAskPrice: (contract_type: string) => Number(price(contract_type, trade_options as TTradeOptions).ask_price),
        getPayout: (contract_type: string) => Number(price(contract_type, trade_options as TTradeOptions).payout),
        getPurchaseReference: () => `replay-${entry}`,
        // Digit and Rise/Fall tick contracts can't be sold before they end.
        isSellAvailable: () => false,
        sellAtMarket: () => undefined,
        getSellPrice: () => 0,
        isResult: (result: string) => details()[10] === result,
        isTradeAgain: () => undefined,
        readDetails: (index: number) => details()[index - 1],
        getLastTick: (raw: boolean, to_string: boolean) => {
            if (raw) return { epoch: epochs[i], quote: quotes[i] };
            return to_string ? quotes[i].toFixed(pip) : quotes[i];
        },
        getLastDigit: () => digits[i],
        getTicks: (to_string: boolean) => {
            const list = tickList();
            return to_string ? list.map(quote => quote.toFixed(pip)) : list;
        },
        getLastDigitList: () => Array.from(digits.subarray(i - TICK_LIST_SIZE + 1, i + 1)),
        checkDirection: (direction: string) => {
            const change = quotes[i] - quotes[i - 1];
            let current = '';
            if (change > 0) current = 'rise';
            if (change < 0) current = 'fall';
            return current === direction;
        },
        getTime: () => epochs[i],
        notify: () => undefined,
        console: () => undefined,
        // Never sends anything: it's a test.
        notifyTelegram: () => undefined,
        getTotalRuns: () => total_runs,
        getBalance: (type: string) => (type === 'STR' ? formatBalance() : balance),
        getTotalProfit: (to_string: boolean) =>
            to_string && total_profit !== 0 ? round(+total_profit) : +total_profit,
        highlightBlock: () => undefined,
    };
    const Bot = new Proxy(bot_functions, {
        get(target, name) {
            if (typeof name !== 'string') return undefined;
            if (name in target) return target[name];
            const feature = UNSUPPORTED_BOT_FUNCTIONS[name] ?? `the ${name} block`;
            return () => {
                throw new Unsupported(feature);
            };
        },
    });
    const alert = (message: unknown) => {
        note = String(message);
    };
    const prompt = () => {
        throw new Unsupported('questions to the user (prompt)');
    };
    const quiet_console = { log: () => undefined };
    const sandbox_window = { alert, prompt, console: quiet_console, Bot, watch, sleep };
    const SandboxMath = Object.create(Math, { random: { value: seededRandom(input.seed ?? 20240101) } });
    const getPurchaseReference = bot_functions.getPurchaseReference;

    while (i < count - 1 && runs.length < max_runs && trades.length < max_trades && !error) {
        resetRun();
        const start = epochs[i];
        let ended: TReplayRun['ended'] = 'stopped';
        try {
            program(Bot, watch, sleep, alert, prompt, quiet_console, sandbox_window, getPurchaseReference, SandboxMath);
        } catch (e) {
            if (e instanceof Unsupported) return { status: 'unsupported', feature: e.feature };
            if (e instanceof EndOfTicks) ended = 'cut_off';
            else if (!(e instanceof StopRun)) {
                ended = 'error';
                error = { message: String((e as Error)?.message ?? e), time: epochs[i] };
            }
        }
        // A contract still open when the ticks ran out never settled: it isn't counted.
        runs.push({ start, end: epochs[i], trades: run_trades, profit: run_profit, ended, note });
        if (ended === 'cut_off') break;
        // Reset and Run again: the next run's first Before Purchase is on the next tick.
        if (i + 1 >= count) break;
        i++;
    }

    return {
        status: 'done',
        trades,
        runs,
        error,
        missing: [...missing.values()],
        first_time: epochs[first_index],
        last_time: epochs[count - 1],
    };
};
