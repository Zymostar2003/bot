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
    notify: jest.fn(),
}));
jest.mock('@/components/shared', () => ({
    getRoundedNumber: value => Number(Number(value).toFixed(2)),
}));

const { observer: globalObserver } = require('../../../../utils/observer');
const OpenContract = require('../OpenContract').default;

const Engine = OpenContract(class {});

const makeEngine = () => {
    const engine = new Engine();
    engine.store = { dispatch: jest.fn() };
    engine.data = {};
    engine.observeOpenContract();
    return engine;
};

describe('an open contract after a reconnect', () => {
    beforeEach(() => {
        mock_api_base.api = { send: jest.fn(() => Promise.resolve({})), onMessage: () => new Subject() };
        mock_api_base.subscriptions.forEach(s => s.unsubscribe());
        mock_api_base.subscriptions = [];
    });

    it('asks Deriv for the contract by id once the account is signed in again', () => {
        const engine = makeEngine();
        engine.contractId = 1007;
        engine.isSold = false;

        globalObserver.emit('api.resubscribed');

        expect(mock_api_base.api.send).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 1007 });
    });

    it('asks for nothing when no contract is open', () => {
        const engine = makeEngine();
        engine.contractId = '';
        globalObserver.emit('api.resubscribed');

        engine.contractId = 1008;
        engine.isSold = true;
        globalObserver.emit('api.resubscribed');

        expect(mock_api_base.api.send).not.toHaveBeenCalled();
    });

    it('stops listening when the bot stops', () => {
        const engine = makeEngine();
        engine.contractId = 1009;
        engine.isSold = false;

        mock_api_base.subscriptions.forEach(s => s.unsubscribe());
        globalObserver.emit('api.resubscribed');

        expect(mock_api_base.api.send).not.toHaveBeenCalled();
    });
});
