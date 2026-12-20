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
const rootReducer = require('../state/reducers').default;
const { start } = require('../state/actions');
const constants = require('../state/constants');
const OpenContract = require('../OpenContract').default;
const Purchase = require('../Purchase').default;
const PurchasePair = require('../PurchasePair').default;
const Sell = require('../Sell').default;
const Total = require('../Total').default;

const Engine = Purchase(PurchasePair(Sell(OpenContract(Total(class {})))));

const FALL_3_TICKS = { amount: 1, basis: 'stake', currency: 'USD', duration: 3, duration_unit: 't', symbol: 'R_100' };

describe('one buy at a time', () => {
    let pending;
    let requests;

    const makeEngine = () => {
        const engine = new Engine();
        engine.store = createStore(rootReducer, applyMiddleware(thunk));
        engine.data = { contract: {}, proposals: [] };
        engine.accountInfo = { loginid: 'VRTC1' };
        engine.options = { timeMachineEnabled: false };
        engine.is_proposal_subscription_required = false;
        engine.updateAndReturnTotalRuns = () => 1;
        engine.tradeOptions = FALL_3_TICKS;
        engine.observeOpenContract();
        engine.store.dispatch({ type: constants.PROPOSALS_READY });
        engine.store.dispatch(start());
        return engine;
    };

    beforeEach(() => {
        pending = [];
        requests = [];
        mock_api_base.subscriptions.forEach(s => s.unsubscribe());
        mock_api_base.subscriptions = [];
        mock_api_base.api = {
            onMessage: () => new Subject(),
            send: jest.fn(
                request =>
                    new Promise((resolve, reject) => {
                        if (request.buy) {
                            requests.push(request);
                            pending.push({ resolve, reject });
                        } else resolve({});
                    })
            ),
        };
    });

    const bought = id => ({
        buy: { contract_id: id, transaction_id: id * 10, buy_price: 1, payout: 1.95, longcode: '' },
    });

    it('sends the duration in ticks with the buy', async () => {
        const engine = makeEngine();
        engine.purchase('PUT');
        expect(requests[0].parameters).toMatchObject({ contract_type: 'PUT', duration: 3, duration_unit: 't' });
        pending[0].resolve(bought(1));
    });

    it('ignores a second Purchase while the first buy is on its way', async () => {
        const engine = makeEngine();
        const first = engine.purchase('PUT');
        const second = engine.purchase('PUT');
        expect(requests).toHaveLength(1);
        await second;

        pending[0].resolve(bought(1));
        await first;
        expect(engine.contractId).toBe(1);
        expect(engine.store.getState().scope).toBe(constants.DURING_PURCHASE);
        // A contract is open now: Purchase does nothing until the next Before Purchase.
        engine.purchase('PUT');
        expect(requests).toHaveLength(1);
    });

    it('lets the next Purchase through once a buy failed', async () => {
        const engine = makeEngine();
        const first = engine.purchase('PUT');
        pending[0].reject({ error: { code: 'InsufficientBalance', message: 'No money' } });
        await expect(first).rejects.toBeTruthy();
        engine.purchase('PUT');
        expect(requests).toHaveLength(2);
    });

    it('guards a pair buy and a single buy against each other', async () => {
        const engine = makeEngine();
        engine.purchase('PUT');
        engine.purchasePair([{ contract_type: 'PUT' }, { contract_type: 'CALL' }]);
        expect(requests).toHaveLength(1);
    });
});
