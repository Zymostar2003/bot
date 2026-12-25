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

const broadcast = require('../../utils/broadcast');
const { settleFromTicks, tickSettlementDrift } = require('../tick-settle');
const OpenContract = require('../OpenContract').default;
const Total = require('../Total').default;

// A 2-second index: ticks every 2 s from epoch 1000.
const stream = quotes => quotes.map((quote, i) => ({ epoch: 1000 + 2 * i, quote }));

const open = extra => ({
    contract_id: 9,
    contract_type: 'CALL',
    currency: 'USD',
    buy_price: 1,
    payout: 1.95,
    tick_count: 1,
    underlying: 'R_25',
    is_expired: 0,
    is_sold: 0,
    status: 'open',
    entry_tick: 100.25,
    entry_tick_time: 1002,
    transaction_ids: { buy: 90 },
    ...extra,
});

describe('settleFromTicks', () => {
    it('reads a Rise win and a Fall loss from the exit tick', () => {
        const ticks = stream([100, 100.25, 100.5]);
        const won = settleFromTicks(open(), ticks, { pip: 2 });
        expect(won).toMatchObject({ status: 'won', profit: 0.95, sell_price: 1.95, exit_tick: 100.5 });
        expect(won.exit_tick_time).toBe(1004);
        expect(won.is_expired).toBe(1);

        const lost = settleFromTicks(open({ contract_type: 'PUT' }), ticks, { pip: 2 });
        expect(lost).toMatchObject({ status: 'lost', profit: -1, sell_price: 0 });
    });

    it('counts an unchanged price as a loss, unless equal is allowed', () => {
        const ticks = stream([100, 100.25, 100.25]);
        expect(settleFromTicks(open(), ticks, { pip: 2 }).status).toBe('lost');
        expect(settleFromTicks(open({ contract_type: 'PUT' }), ticks, { pip: 2 }).status).toBe('lost');
        expect(settleFromTicks(open({ contract_type: 'CALLE' }), ticks, { pip: 2 }).status).toBe('won');
        expect(settleFromTicks(open({ contract_type: 'PUTE' }), ticks, { pip: 2 }).status).toBe('won');
    });

    it('waits for the whole duration', () => {
        const ticks = stream([100, 100.25, 100.5, 100.75]);
        expect(settleFromTicks(open({ tick_count: 3 }), ticks, { pip: 2 })).toBeNull();
        const done = settleFromTicks(open({ tick_count: 3 }), [...ticks, { epoch: 1008, quote: 99 }], { pip: 2 });
        expect(done).toMatchObject({ status: 'lost', exit_tick: 99, exit_tick_time: 1008 });
    });

    it('settles N=3 from the entry spot T0 to the exit spot T3, whatever T1 and T2 do', () => {
        // T0=100.00 at epoch 1002, then T1=99.80, T2=100.10, T3.
        const fall = open({ contract_type: 'PUT', tick_count: 3, entry_tick: 100.0 });
        const rise = open({ contract_type: 'CALL', tick_count: 3, entry_tick: 100.0 });
        const ticks = t3 => stream([100.3, 100.0, 99.8, 100.1, t3]);

        expect(settleFromTicks(fall, ticks(99.5), { pip: 2 })).toMatchObject({ status: 'won', exit_tick: 99.5 });
        expect(settleFromTicks(fall, ticks(100.2), { pip: 2 }).status).toBe('lost');
        expect(settleFromTicks(fall, ticks(100.0), { pip: 2 }).status).toBe('lost');

        expect(settleFromTicks(rise, ticks(100.2), { pip: 2 }).status).toBe('won');
        expect(settleFromTicks(rise, ticks(99.5), { pip: 2 }).status).toBe('lost');
        expect(settleFromTicks(rise, ticks(100.0), { pip: 2 }).status).toBe('lost');
        // T3 above T2 but below T0: a Fall win, not a one-tick Rise.
        expect(settleFromTicks(fall, ticks(99.9), { pip: 2 }).status).toBe('won');
        expect(settleFromTicks(rise, ticks(99.9), { pip: 2 }).status).toBe('lost');

        expect(
            settleFromTicks(open({ contract_type: 'PUTE', tick_count: 3, entry_tick: 100.0 }), ticks(100.0), { pip: 2 })
                .status
        ).toBe('won');
    });

    it('over more than 3 ticks, a last tick against the trade does not lose it while the exit beats the entry', () => {
        // N=5. Rise: T0=100.00 at epoch 1002, up to T4=100.80, then T5 drops to 100.40, still above the entry: won.
        const rise = open({ contract_type: 'CALL', tick_count: 5, entry_tick: 100.0 });
        const rising = stream([99.9, 100.0, 100.3, 100.5, 100.6, 100.8, 100.4]);
        expect(settleFromTicks(rise, rising, { pip: 2 })).toMatchObject({ status: 'won', exit_tick: 100.4 });
        // Fall: down to T4=99.20, then T5 bounces to 99.60, still below the entry: won.
        const fall = open({ contract_type: 'PUT', tick_count: 5, entry_tick: 100.0 });
        const falling = stream([100.1, 100.0, 99.7, 99.5, 99.4, 99.2, 99.6]);
        expect(settleFromTicks(fall, falling, { pip: 2 })).toMatchObject({ status: 'won', exit_tick: 99.6 });
        // The other way round: a last tick with the trade doesn't win it while the exit is on the wrong side.
        expect(settleFromTicks(rise, stream([99.9, 100.0, 99.6, 99.4, 99.3, 99.5, 99.8]), { pip: 2 }).status).toBe(
            'lost'
        );
        expect(
            settleFromTicks(fall, stream([100.1, 100.0, 100.4, 100.6, 100.7, 100.5, 100.2]), { pip: 2 }).status
        ).toBe('lost');
        // N=10: only T10 against T0 counts, whatever the ticks in between and the last one did.
        const ten = open({ contract_type: 'CALL', tick_count: 10, entry_tick: 100.0 });
        const path = [100.0, 100.4, 100.9, 101.2, 101.0, 101.5, 101.8, 102.0, 101.9, 102.3];
        expect(settleFromTicks(ten, stream([99.9, ...path, 100.1]), { pip: 2 }).status).toBe('won'); // T10 < T9, > T0
        expect(settleFromTicks(ten, stream([99.9, ...path, 100.0]), { pip: 2 }).status).toBe('lost'); // a tie
    });

    it('never settles a digit contract from the tick stream', () => {
        const ticks = stream([100, 100.25, 100.5, 100.75]);
        ['DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'].forEach(contract_type => {
            expect(settleFromTicks(open({ contract_type, tick_count: 1 }), ticks, { pip: 2 })).toBeNull();
        });
    });

    it('uses the purchase for a duration or payout Deriv left out', () => {
        const ticks = stream([100, 100.25, 100.5]);
        const contract = open({ tick_count: undefined, payout: undefined });
        expect(settleFromTicks(contract, ticks, { pip: 2 })).toBeNull();
        expect(settleFromTicks(contract, ticks, { pip: 2, tick_count: 1, payout: 1.9 })).toMatchObject({
            status: 'won',
            profit: 0.9,
        });
    });

    it('leaves Deriv to decide when it is unsure', () => {
        const ticks = stream([100, 100.25, 100.5]);
        // Not known yet, or already finished
        expect(settleFromTicks(open({ entry_tick_time: undefined }), ticks, { pip: 2 })).toBeNull();
        expect(settleFromTicks(open({ is_expired: 1 }), ticks, { pip: 2 })).toBeNull();
        // Digits, Higher/Lower
        expect(settleFromTicks(open({ contract_type: 'DIGITEVEN' }), ticks, { pip: 2 })).toBeNull();
        expect(settleFromTicks(open(), ticks, { pip: 2, has_barrier: true })).toBeNull();
        expect(settleFromTicks(open({ barrier: '+0.30' }), ticks, { pip: 2 })).toBeNull();
        // The stream disagrees with Deriv's entry tick, or a tick is missing
        expect(settleFromTicks(open({ entry_tick: 100.3 }), ticks, { pip: 2 })).toBeNull();
        const gap = [...stream([100, 100.25]), { epoch: 1006, quote: 101 }];
        expect(settleFromTicks(open(), gap, { pip: 2 })).toBeNull();
    });
});

describe('the engine with tick settlement', () => {
    const Engine = OpenContract(Total(class {}));
    let accounts = 0;

    const makeEngine = () => {
        const engine = new Engine();
        engine.accountInfo = { loginid: `DOT${++accounts}` };
        engine.symbol = 'R_25';
        engine.data = { contract: {}, proposals: [] };
        engine.tradeOptions = { duration: 1, duration_unit: 't', amount: 1 };
        engine.getPipSize = () => 2;
        engine.store = { dispatch: jest.fn() };
        engine.$scope = { ticksService: { ticks: new Map() } };
        engine.observeOpenContract();
        engine.contractId = 9;
        engine.isSold = false;
        return engine;
    };
    const poc = contract => handler({ data: { msg_type: 'proposal_open_contract', proposal_open_contract: contract } });

    beforeEach(() => jest.clearAllMocks());

    it('finishes the contract on its exit tick, before Deriv reports it', () => {
        const engine = makeEngine();
        const after = jest.fn();
        engine.afterPromise = after;

        poc(open());
        expect(after).not.toHaveBeenCalled();

        engine.settleFromTickStream(stream([100, 100.25, 100.5]));
        expect(after).toHaveBeenCalledTimes(1);
        expect(engine.contractId).toBe('');
        expect(engine.getTotalProfit()).toBe(0.95);
        expect(engine.isSold).toBe(true);
        expect(engine.store.dispatch).toHaveBeenCalledTimes(2); // open contract, then sell

        // Deriv's own result agrees: nothing to correct, the bot isn't run again.
        poc(open({ is_expired: 1, is_sold: 1, sell_price: 1.95, bid_price: 1.95, profit: 0.95, status: 'won' }));
        expect(after).toHaveBeenCalledTimes(1);
        expect(broadcast.contractCorrected).not.toHaveBeenCalled();
        expect(engine.getTotalProfit()).toBe(0.95);
    });

    it('finishes at once when the exit tick came before the entry update', () => {
        const engine = makeEngine();
        engine.afterPromise = jest.fn();
        engine.$scope.ticksService.ticks.set('R_25', stream([100, 100.25, 100.5]));
        poc(open());
        expect(engine.afterPromise).toHaveBeenCalledTimes(1);
    });

    it('takes Deriv’s result if it ever differs', () => {
        const engine = makeEngine();
        engine.afterPromise = jest.fn();
        poc(open());
        engine.settleFromTickStream(stream([100, 100.25, 100.5]));
        expect(engine.getTotalProfit()).toBe(0.95);

        poc(open({ is_expired: 1, is_sold: 1, sell_price: 0, bid_price: 0, profit: -1, status: 'lost' }));
        expect(engine.getTotalProfit()).toBe(-1);
        expect(engine.getAccountStat()).toMatchObject({ totalWins: 0, totalLosses: 1 });
        expect(broadcast.contractCorrected).toHaveBeenCalledWith(expect.objectContaining({ profit: -1 }));
        expect(broadcast.notify).toHaveBeenCalledWith('warn', expect.any(String));
    });

    it('still waits for Deriv on digit contracts', () => {
        const engine = makeEngine();
        engine.afterPromise = jest.fn();
        poc(open({ contract_type: 'DIGITEVEN' }));
        engine.settleFromTickStream(stream([100, 100.25, 100.5]));
        expect(engine.afterPromise).not.toHaveBeenCalled();
    });
});

describe('tickSettlementDrift', () => {
    const local = settleFromTicks(
        open({ contract_type: 'PUT', tick_count: 3, entry_tick: 100.0 }),
        stream([100.3, 100.0, 99.8, 100.1, 99.5]),
        {
            pip: 2,
        }
    );
    const deriv = extra => ({ ...local, settled_from_ticks: undefined, is_sold: 1, ...extra });

    it('is empty when Deriv read the same ticks', () => {
        expect(tickSettlementDrift(local, deriv())).toEqual([]);
    });

    it('lists the ticks and result Deriv read differently', () => {
        const drift = tickSettlementDrift(
            local,
            deriv({ exit_tick: 100.2, exit_tick_time: 1010, status: 'lost', profit: -1 })
        );
        expect(drift.map(d => d.field)).toEqual(['exit_tick_time', 'exit_tick', 'status', 'profit']);
        expect(drift[1]).toEqual({ field: 'exit_tick', client: 99.5, deriv: 100.2 });
    });

    it('flags a different entry tick even when the result agrees', () => {
        const drift = tickSettlementDrift(local, deriv({ entry_tick: 100.05, entry_tick_time: 1004 }));
        expect(drift.map(d => d.field)).toEqual(['entry_tick_time', 'entry_spot']);
    });
});
