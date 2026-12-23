jest.mock('@/components/shared', () => ({
    getRoundedNumber: (value, currency) => Number(Number(value).toFixed(currency === 'BTC' ? 8 : 2)),
    formatTime: () => '00:00:00',
}));

let handler;
jest.mock('../../../api/api-base', () => ({
    api_base: {
        api: { onMessage: () => ({ subscribe: fn => ((handler = fn), { unsubscribe() {} }) }) },
        account_info: { loginid: 'DOT1' },
        pushSubscription: () => {},
    },
}));
jest.mock('../../utils/broadcast', () => ({
    contract: jest.fn(),
    contractCorrected: jest.fn(),
    contractStatus: jest.fn(),
    info: jest.fn(),
    log: jest.fn(),
    notify: jest.fn(),
}));

const OpenContract = require('../OpenContract').default;
const { EXIT_TICK_WAIT_MS } = require('../OpenContract');
const Total = require('../Total').default;

// A 2-second index: ticks every 2 s from epoch 1000.
const stream = quotes => quotes.map((quote, i) => ({ epoch: 1000 + 2 * i, quote }));

// A 1-tick Over 4 bought on the tick at 1002: its entry and exit tick is the one at 1004.
const over = extra => ({
    contract_id: 11,
    contract_type: 'DIGITOVER',
    currency: 'USD',
    buy_price: 2,
    payout: 3.76,
    underlying: 'R_25',
    is_expired: 1,
    is_sold: 0,
    status: 'open',
    entry_tick: 100.53,
    entry_tick_time: 1004,
    exit_tick: 100.53,
    exit_tick_time: 1004,
    bid_price: 0,
    transaction_ids: { buy: 110 },
    ...extra,
});
const sold = extra => over({ is_sold: 1, sell_price: 0, profit: -2, status: 'lost', ...extra });

describe('a contract Deriv reports over before its exit tick reaches the bot', () => {
    const Engine = OpenContract(Total(class {}));
    let accounts = 0;

    const makeEngine = quotes => {
        const engine = new Engine();
        engine.accountInfo = { loginid: `XT${++accounts}` };
        engine.symbol = 'R_25';
        engine.data = { contract: {}, proposals: [] };
        engine.tradeOptions = { duration: 1, duration_unit: 't', amount: 2 };
        engine.getPipSize = () => 2;
        engine.store = { dispatch: jest.fn() };
        engine.$scope = { ticksService: { ticks: new Map([['R_25', stream(quotes)]]) } };
        engine.observeOpenContract();
        engine.contractId = 11;
        engine.isSold = false;
        engine.afterPromise = jest.fn();
        return engine;
    };
    const poc = contract => handler({ data: { msg_type: 'proposal_open_contract', proposal_open_contract: contract } });
    // The bot's tick stream gets a new tick (what Ticks.js does on every tick).
    const tick = (engine, quotes) => {
        const ticks = stream(quotes);
        engine.$scope.ticksService.ticks.set('R_25', ticks);
        engine.settleFromTickStream(ticks);
        engine.finishWaitingContract(ticks);
    };

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('finishes at once when the exit tick is already in the tick stream', () => {
        const engine = makeEngine([100.12, 100.27, 100.53]); // up to 1004
        poc(over());
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
        expect(engine.contractId).toBe('');
        expect(engine.getTotalProfit()).toBe(-2);
    });

    it('waits for the exit tick, then finishes on it', () => {
        const engine = makeEngine([100.12, 100.27]); // up to 1002: the tick at 1004 isn't in yet
        poc(over());
        expect(engine.afterPromise).not.toHaveBeenCalled();
        expect(engine.contractId).toBe(11);
        expect(engine.getTotalProfit()).toBe(0);

        tick(engine, [100.12, 100.27, 100.53]);
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
        expect(engine.contractId).toBe('');
        expect(engine.isSold).toBe(true);
        expect(engine.getTotalProfit()).toBe(-2);
    });

    it('takes Deriv’s sale if it comes while waiting, and finishes once', () => {
        const engine = makeEngine([100.12, 100.27]);
        poc(over());
        poc(sold());
        expect(engine.afterPromise).not.toHaveBeenCalled();

        tick(engine, [100.12, 100.27, 100.53]);
        tick(engine, [100.12, 100.27, 100.53, 100.88]);
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
        expect(engine.data.contract).toMatchObject({ is_sold: 1, sell_price: 0 });
        expect(engine.getAccountStat()).toMatchObject({ totalWins: 0, totalLosses: 1 });
        expect(engine.getTotalProfit()).toBe(-2);

        jest.advanceTimersByTime(EXIT_TICK_WAIT_MS);
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
    });

    it('waits through a tick older than the exit tick', () => {
        const engine = makeEngine([100.12]); // up to 1000
        poc(over());
        tick(engine, [100.12, 100.27]); // 1002
        expect(engine.afterPromise).not.toHaveBeenCalled();
        tick(engine, [100.12, 100.27, 100.53]); // 1004
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
    });

    it('finishes on a later tick if the exit tick itself never came', () => {
        const engine = makeEngine([100.12, 100.27]);
        poc(over());
        engine.$scope.ticksService.ticks.set('R_25', [...stream([100.12, 100.27]), { epoch: 1006, quote: 100.9 }]);
        engine.finishWaitingContract(engine.$scope.ticksService.ticks.get('R_25'));
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
    });

    it('doesn’t wait for ever when no tick comes', () => {
        const engine = makeEngine([100.12, 100.27]);
        poc(over());
        jest.advanceTimersByTime(EXIT_TICK_WAIT_MS - 1);
        expect(engine.afterPromise).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
        expect(engine.getTotalProfit()).toBe(-2);
    });

    it('doesn’t wait for a contract on another market, or without a tick stream', () => {
        const other = makeEngine([100.12, 100.27]);
        poc(over({ underlying: 'R_50' }));
        expect(other.afterPromise).toHaveBeenCalledTimes(1);

        const none = makeEngine([]);
        none.$scope.ticksService.ticks = new Map();
        poc(over());
        expect(none.afterPromise).toHaveBeenCalledTimes(1);
    });

    it('doesn’t wait for a contract sold before it expired', () => {
        const engine = makeEngine([100.12, 100.27]);
        poc(sold({ is_expired: 0, exit_tick: undefined, exit_tick_time: undefined, sell_price: 1.1, profit: -0.9 }));
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
        expect(engine.getTotalProfit()).toBe(-0.9);
    });
});
