import { Subject } from 'rxjs';

const mock_api_base = {
    api: null,
    subscriptions: [],
    pushSubscription(subscription) {
        this.subscriptions.push(subscription);
    },
    account_info: { loginid: 'VRTC1' },
};

jest.mock('../../../api/api-base', () => ({ api_base: mock_api_base, API_RESUBSCRIBED_EVENT: 'api.resubscribed' }));
jest.mock('../../utils/broadcast', () => ({
    contract: jest.fn(),
    contractCorrected: jest.fn(),
    contractStatus: jest.fn(),
    info: jest.fn(),
    log: jest.fn(),
    notify: jest.fn(),
}));
jest.mock('@/components/shared', () => ({
    getRoundedNumber: value => Number(Number(value).toFixed(2)),
    formatTime: () => '00:00:00',
    isEmptyObject: value => !value || (typeof value === 'object' && Object.keys(value).length === 0),
}));
jest.mock('@/utils/ai-mode/ai-mode', () => ({ aiMode: { is_armed: false, onPurchased: jest.fn() } }));

const { applyMiddleware, createStore } = require('redux');
const { thunk } = require('redux-thunk');
const broadcast = require('../../utils/broadcast');
const { observer: globalObserver } = require('../../../../utils/observer');
const { createDetails } = require('../../utils/helpers');
const rootReducer = require('../state/reducers').default;
const { start } = require('../state/actions');
const constants = require('../state/constants');
const { combinePair, pairBuyRequests } = require('../pair');
const OpenContract = require('../OpenContract').default;
const PurchasePair = require('../PurchasePair').default;
const Sell = require('../Sell').default;
const Total = require('../Total').default;

const OVER_UNDER = {
    amount: 1,
    basis: 'stake',
    currency: 'USD',
    duration: 1,
    duration_unit: 't',
    symbol: '1HZ100V',
    prediction: 3,
};

describe('the buy requests for two contracts', () => {
    it('gives each digit contract its own prediction: Over 5 and Under 4', () => {
        const [over, under] = pairBuyRequests(
            [
                { contract_type: 'DIGITOVER', prediction: 5 },
                { contract_type: 'DIGITUNDER', prediction: 4 },
            ],
            OVER_UNDER
        );
        expect(over).toMatchObject({ buy: '1', price: 1, parameters: { contract_type: 'DIGITOVER', barrier: 5 } });
        expect(under).toMatchObject({ buy: '1', price: 1, parameters: { contract_type: 'DIGITUNDER', barrier: 4 } });
        expect(over.parameters).toMatchObject({ amount: 1, duration: 1, duration_unit: 't', symbol: '1HZ100V' });
    });

    it("uses Trade options' prediction for a contract without its own", () => {
        const [, under] = pairBuyRequests(
            [
                { contract_type: 'DIGITOVER', prediction: 5 },
                { contract_type: 'DIGITUNDER', prediction: undefined },
            ],
            OVER_UNDER
        );
        expect(under.parameters.barrier).toBe(3);
    });

    it('ignores predictions for a trade type that takes none (Rise/Fall)', () => {
        const rise_fall = { ...OVER_UNDER, prediction: undefined };
        const requests = pairBuyRequests(
            [
                { contract_type: 'CALL', prediction: 5 },
                { contract_type: 'PUT', prediction: 4 },
            ],
            rise_fall
        );
        requests.forEach(request => expect(request.parameters.barrier).toBeUndefined());
        expect(requests.map(request => request.parameters.contract_type)).toEqual(['CALL', 'PUT']);
    });
});

const finished = (contract_id, contract_type, sell_price) => ({
    contract_id,
    contract_type,
    currency: 'USD',
    buy_price: 1,
    sell_price,
    is_sold: 1,
    entry_tick: 100.11,
    entry_tick_time: 1700000001,
    exit_tick: 100.23,
    exit_tick_time: 1700000002,
    transaction_ids: { buy: contract_id * 10, sell: contract_id * 10 + 1 },
});

describe('the two contracts read as one', () => {
    it('is a win when the pair made money: Over wins, Under loses', () => {
        const pair = combinePair([finished(1, 'DIGITOVER', 2.37), finished(2, 'DIGITUNDER', 0)], true);
        expect(pair).toMatchObject({ buy_price: 2, sell_price: 2.37, profit: 0.37, status: 'won', is_sold: 1 });
        expect(pair.contract_type).toBe('DIGITOVER + DIGITUNDER');
        const details = createDetails(pair);
        expect(details[0]).toBe(10); // the first contract's buy transaction
        expect(details[3]).toBe(0.37);
        expect(details[10]).toBe('win');
    });

    it('is a loss when both lose (the last digit was 4 or 5)', () => {
        const pair = combinePair([finished(1, 'DIGITOVER', 0), finished(2, 'DIGITUNDER', 0)], true);
        expect(pair.profit).toBe(-2);
        expect(createDetails(pair)[10]).toBe('loss');
    });

    it('adds up the current values while the contracts are open', () => {
        const open = (id, bid) => ({
            contract_id: id,
            contract_type: 'CALL',
            currency: 'USD',
            buy_price: 1,
            bid_price: bid,
        });
        const pair = combinePair([open(1, 1.4), open(2, 0.5)], false);
        expect(pair).toMatchObject({ buy_price: 2, bid_price: 1.9, profit: -0.1 });
        expect(pair.sell_price).toBeUndefined();
    });
});

const Engine = PurchasePair(Sell(OpenContract(Total(class {}))));

const makeEngine = () => {
    const engine = new Engine();
    engine.store = createStore(rootReducer, applyMiddleware(thunk));
    engine.data = { contract: {}, proposals: [] };
    engine.accountInfo = { loginid: 'VRTC1' };
    engine.tradeOptions = OVER_UNDER;
    engine.observeOpenContract();
    engine.store.dispatch({ type: constants.PROPOSALS_READY });
    engine.store.dispatch(start());
    return engine;
};

describe('buying two contracts on the same tick', () => {
    let messages;
    let buys;

    const buyResponse = (contract_id, payout = 2.37) => ({
        buy: {
            contract_id,
            transaction_id: contract_id * 10,
            buy_price: 1,
            payout,
            longcode: `contract ${contract_id}`,
        },
    });
    const update = contract =>
        messages.next({ data: { msg_type: 'proposal_open_contract', proposal_open_contract: contract } });
    const open = (contract_id, contract_type) => ({
        contract_id,
        contract_type,
        currency: 'USD',
        buy_price: 1,
        bid_price: 1,
        is_sold: 0,
        is_expired: 0,
        is_valid_to_sell: 0,
        entry_tick: 100.11,
        entry_tick_time: 1700000001,
        transaction_ids: { buy: contract_id * 10 },
    });
    const expired = (contract_id, contract_type, bid_price) => ({
        ...open(contract_id, contract_type),
        is_expired: 1,
        bid_price,
        exit_tick: 100.23,
        exit_tick_time: 1700000002,
    });

    beforeEach(() => {
        jest.clearAllMocks();
        globalObserver.emit('statistics.clear');
        messages = new Subject();
        buys = [];
        mock_api_base.subscriptions.forEach(s => s.unsubscribe());
        mock_api_base.subscriptions = [];
        mock_api_base.api = {
            onMessage: () => messages,
            send: jest.fn(request => {
                if (request.buy) {
                    buys.push(request);
                    return Promise.resolve(buyResponse(100 + buys.length));
                }
                return Promise.resolve({});
            }),
        };
    });

    const legs = [
        { contract_type: 'DIGITOVER', prediction: 5 },
        { contract_type: 'DIGITUNDER', prediction: 4 },
    ];

    it('sends both buys together, then waits for both contracts before After Purchase', async () => {
        const engine = makeEngine();
        const after = jest.fn();
        engine.afterPromise = after;

        const bought = engine.purchasePair(legs);
        // Both requests are out before either answer is in.
        expect(buys.map(b => [b.parameters.contract_type, b.parameters.barrier])).toEqual([
            ['DIGITOVER', 5],
            ['DIGITUNDER', 4],
        ]);
        await bought;

        expect(engine.store.getState().scope).toBe(constants.DURING_PURCHASE);
        expect(engine.contractId).toBe(101);
        expect(broadcast.contractStatus).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'contract.purchase_received', data: 1010 })
        );
        expect(broadcast.contractStatus).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'contract.purchase_received', data: 1020 })
        );

        update(open(101, 'DIGITOVER'));
        update(open(102, 'DIGITUNDER'));
        expect(engine.store.getState()).toMatchObject({ scope: constants.DURING_PURCHASE, openContract: true });

        // The exit digit was 7: Over 5 wins, Under 4 loses.
        update(expired(101, 'DIGITOVER', 2.37));
        expect(engine.store.getState().scope).toBe(constants.DURING_PURCHASE);
        expect(after).not.toHaveBeenCalled();

        update(expired(102, 'DIGITUNDER', 0));
        expect(engine.store.getState().scope).toBe(constants.STOP);
        expect(after).toHaveBeenCalledTimes(1);
        expect(engine.contractId).toBe('');
        expect(engine.isSold).toBe(true);
        expect(createDetails(engine.data.contract)[3]).toBe(0.37);
        expect(createDetails(engine.data.contract)[10]).toBe('win');

        // Each contract is shown and counted on its own; the pair closes once.
        const shown = broadcast.contract.mock.calls.map(([c]) => c.contract_id);
        expect(shown).toEqual(expect.arrayContaining([101, 102]));
        expect(engine.getAccountStat()).toMatchObject({
            totalWins: 1,
            totalLosses: 1,
            totalProfit: 0.37,
            totalRuns: 2,
        });
        expect(broadcast.contractStatus.mock.calls.filter(([s]) => s.id === 'contract.sold')).toHaveLength(1);
    });

    it('goes on with the one contract bought when the other is refused', async () => {
        mock_api_base.api.send = jest.fn(request => {
            if (!request.buy) return Promise.resolve({});
            buys.push(request);
            if (request.parameters.contract_type === 'DIGITUNDER')
                return Promise.reject({ error: { code: 'InsufficientBalance', message: 'Not enough money' } });
            return Promise.resolve(buyResponse(201));
        });
        const engine = makeEngine();
        await engine.purchasePair(legs);

        expect(broadcast.notify).toHaveBeenCalledWith(
            'warn',
            expect.stringContaining('Only one of the two contracts was bought')
        );
        expect(engine.pair.ids).toEqual([201]);
        update(expired(201, 'DIGITOVER', 0));
        expect(engine.store.getState().scope).toBe(constants.STOP);
        expect(createDetails(engine.data.contract)[3]).toBe(-1);
    });

    it('stops on the error when neither contract is bought', async () => {
        mock_api_base.api.send = jest.fn(() =>
            Promise.reject({ error: { code: 'InsufficientBalance', message: 'Not enough money' } })
        );
        const engine = makeEngine();
        await expect(engine.purchasePair(legs)).rejects.toMatchObject({ error: { code: 'InsufficientBalance' } });
        expect(engine.store.getState().scope).toBe(constants.BEFORE_PURCHASE);
    });

    it('buys nothing outside Purchase conditions, or without two contract types', async () => {
        const engine = makeEngine();
        await expect(engine.purchasePair([{ contract_type: 'DIGITOVER' }])).rejects.toMatchObject({
            error: { code: 'InvalidPair' },
        });
        engine.store.dispatch({ type: constants.PURCHASE_SUCCESSFUL });
        await engine.purchasePair(legs);
        expect(buys).toHaveLength(0);
    });

    it('asks Deriv for each open contract of the pair after a reconnect', async () => {
        const engine = makeEngine();
        await engine.purchasePair(legs);
        update(expired(101, 'DIGITOVER', 2.37));
        mock_api_base.api.send.mockClear();

        globalObserver.emit('api.resubscribed');

        expect(mock_api_base.api.send).toHaveBeenCalledTimes(1);
        expect(mock_api_base.api.send).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 102 });
    });

    it('tells the app which contracts it counts itself, so they are not logged twice', async () => {
        const engine = makeEngine();
        engine.$scope = { stopped: false };
        await engine.purchasePair(legs);
        update(expired(101, 'DIGITOVER', 2.37));

        // Running: both contracts are the bot's to count, the finished one and the open one.
        expect(engine.countsPairContract(101)).toBe(true);
        expect(engine.countsPairContract(102)).toBe(true);
        expect(engine.countsPairContract(999)).toBe(false);

        // Stopped: the bot no longer hears about the open one, so the app's backup records it.
        engine.$scope.stopped = true;
        expect(engine.countsPairContract(101)).toBe(true);
        expect(engine.countsPairContract(102)).toBe(false);
    });

    it('sells both contracts when Sell conditions sell the pair', async () => {
        const engine = makeEngine();
        engine.options = {};
        await engine.purchasePair([
            { contract_type: 'CALL', prediction: undefined },
            { contract_type: 'PUT', prediction: undefined },
        ]);
        update({ ...open(101, 'CALL'), is_valid_to_sell: 1 });
        update({ ...open(102, 'PUT'), is_valid_to_sell: 1 });
        expect(engine.isSellAtMarketAvailable()).toBeTruthy();

        await engine.sellAtMarket();

        const sold = mock_api_base.api.send.mock.calls.map(([request]) => request.sell).filter(Boolean);
        expect(sold).toEqual([101, 102]);
    });
});
