jest.mock('../../../api/api-base', () => ({ api_base: {} }));
jest.mock('../../utils/broadcast', () => ({ contract: jest.fn(), contractStatus: jest.fn() }));
jest.mock('@/components/shared', () => ({
    getRoundedNumber: (value, currency) => Number(Number(value).toFixed(currency === 'BTC' ? 8 : 2)),
    formatTime: () => '00:00:00',
}));

const { isFinalOnExpiry, withFinalValue } = require('../OpenContract');
const { createDetails } = require('../../utils/helpers');

const expired = extra => ({
    contract_id: 7,
    contract_type: 'DIGITEVEN',
    currency: 'USD',
    buy_price: 1,
    is_expired: 1,
    is_sold: 0,
    exit_tick_time: 1700000003,
    entry_tick_time: 1700000001,
    transaction_ids: { buy: 70 },
    ...extra,
});

describe('finishing a contract at expiry', () => {
    it('treats an expired contract with its exit tick and value as final', () => {
        expect(isFinalOnExpiry(expired({ bid_price: 1.95 }))).toBe(true);
        expect(isFinalOnExpiry(expired({ bid_price: 0 }))).toBe(true);
    });

    it('waits while the exit tick or the final value is missing', () => {
        expect(isFinalOnExpiry(expired({ bid_price: 1.95, exit_tick_time: undefined }))).toBe(false);
        expect(isFinalOnExpiry(expired({ bid_price: undefined }))).toBe(false);
        expect(isFinalOnExpiry(expired({ bid_price: 1.95, is_expired: 0 }))).toBe(false);
    });

    it('leaves multipliers and accumulators to their sale', () => {
        expect(isFinalOnExpiry(expired({ bid_price: 2, contract_type: 'MULTUP' }))).toBe(false);
        expect(isFinalOnExpiry(expired({ bid_price: 2, contract_type: 'ACCU' }))).toBe(false);
    });

    it('reads a win from the final value', () => {
        const details = createDetails(withFinalValue(expired({ bid_price: 1.95 })));
        expect(details[2]).toBe(1.95); // sell price
        expect(details[3]).toBe(0.95); // profit
        expect(details[10]).toBe('win');
    });

    it('reads a loss from the final value', () => {
        const contract = withFinalValue(expired({ bid_price: 0 }));
        expect(contract.profit).toBe(-1);
        expect(createDetails(contract)[10]).toBe('loss');
    });
});
