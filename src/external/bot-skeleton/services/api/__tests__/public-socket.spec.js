import { toLegacyResponse } from '../public-socket';

describe('toLegacyResponse', () => {
    it('turns text amounts into numbers so totals add up', () => {
        const response = toLegacyResponse({
            msg_type: 'proposal_open_contract',
            proposal_open_contract: {
                contract_id: '123',
                buy_price: '1.00',
                payout: '1.95',
                bid_price: '1.95',
                profit: '0.95',
                sell_price: '1.95',
                transaction_ids: { buy: '111', sell: '222' },
                barrier: '5',
            },
        });
        const contract = response.proposal_open_contract;
        expect(contract.buy_price + contract.profit).toBe(1.95);
        expect(contract.payout).toBe(1.95);
        expect(contract.sell_price).toBe(1.95);
        // Ids and barriers stay as sent.
        expect(contract.contract_id).toBe('123');
        expect(contract.transaction_ids).toEqual({ buy: '111', sell: '222' });
        expect(contract.barrier).toBe('5');
    });

    it('fills entry and exit from the new spot names, keeping the shown digits', () => {
        const { proposal_open_contract: contract } = toLegacyResponse({
            proposal_open_contract: {
                entry_spot: '1234.50',
                entry_spot_time: '1700000001',
                exit_spot: '1235.10',
                exit_spot_time: 1700000005,
                underlying_symbol: '1HZ25V',
            },
        });
        expect(contract.entry_tick).toBe(1234.5);
        expect(contract.entry_tick_display_value).toBe('1234.50');
        expect(contract.entry_tick_time).toBe(1700000001);
        expect(contract.exit_tick).toBe(1235.1);
        expect(contract.exit_tick_display_value).toBe('1235.10');
        expect(contract.exit_tick_time).toBe(1700000005);
        expect(contract.underlying).toBe('1HZ25V');
    });

    it('uses the sell spot as the exit when there is no exit spot', () => {
        const { proposal_open_contract: contract } = toLegacyResponse({
            proposal_open_contract: { entry_tick: 10.2, sell_spot: '10.40', sell_spot_time: 1700000009 },
        });
        expect(contract.entry_tick_display_value).toBe('10.2');
        expect(contract.exit_tick_display_value).toBe('10.40');
        expect(contract.exit_tick_time).toBe(1700000009);
    });

    it('leaves exit empty while the contract is open', () => {
        const { proposal_open_contract: contract } = toLegacyResponse({
            proposal_open_contract: { entry_spot: '7.1', current_spot: '7.3' },
        });
        expect(contract.current_spot).toBe(7.3);
        expect('exit_tick' in contract).toBe(false);
        expect('exit_tick_display_value' in contract).toBe(false);
    });

    it('keeps legacy contracts as they were', () => {
        const legacy = {
            entry_tick: 5.12,
            entry_tick_display_value: '5.120',
            entry_tick_time: 1,
            exit_tick: 5.2,
            exit_tick_display_value: '5.200',
            exit_tick_time: 2,
            profit: -1,
        };
        const { proposal_open_contract: contract } = toLegacyResponse({ proposal_open_contract: { ...legacy } });
        expect(contract).toMatchObject(legacy);
    });

    it('turns buy, sell, transaction and balance amounts into numbers', () => {
        const response = toLegacyResponse({
            buy: { buy_price: '1.00', balance_after: '9,999.00', contract_id: 5 },
            transaction: { amount: '-1.00', balance: '9999.00', action: 'buy' },
            balance: { balance: '10,000.00', currency: 'USD' },
        });
        expect(response.buy.buy_price).toBe(1);
        expect(response.buy.balance_after).toBe(9999);
        expect(response.transaction.amount).toBe(-1);
        expect(response.balance.balance).toBe(10000);
        expect(response.balance.currency).toBe('USD');
    });
});
