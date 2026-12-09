import { runInAction } from 'mobx';
import { getContractName, getRemaining, isHighLow } from '../contract-labels';
import { toClosedPosition, toPosition } from '../manual-trader-store';

jest.mock('@/components/shared', () => ({ getAppId: () => '1089' }));

type TStream = (message: Record<string, unknown>) => void;
const streams: Record<string, TStream> = {};
const sent: Record<string, unknown>[] = [];

jest.mock('../trading-socket', () => {
    const actual = jest.requireActual('../trading-socket');
    class FakeSocket {
        open = jest.fn().mockResolvedValue(undefined);
        close = jest.fn();
        send = jest.fn((payload: Record<string, unknown>, onStream?: TStream) => {
            sent.push(payload);
            if (onStream) streams[Object.keys(payload)[0]] = onStream;
            if ('portfolio' in payload) return Promise.resolve({ portfolio: { contracts: [] } });
            if ('buy' in payload)
                return Promise.resolve({
                    buy: { contract_id: 42, buy_price: 1, payout: 1.95, shortcode: 'CALL_R_10_1.95_1_5T_S0P_0' },
                });
            return Promise.resolve({});
        });
    }
    return { __esModule: true, ...actual, default: FakeSocket };
});

jest.mock('../options-auth', () => ({
    ...jest.requireActual('../options-auth'),
    getTradingSocketUrl: jest.fn().mockResolvedValue('wss://example.test/ws'),
}));

describe('contract labels (ported from DTrader)', () => {
    it('tells Rise/Fall from Higher/Lower by the shortcode barrier', () => {
        expect(isHighLow('CALL_R_10_19.54_1712345678_5T_S0P_0')).toBe(false);
        expect(isHighLow('CALL_R_10_19.54_1712345678_5T_S37P_0')).toBe(true);
        expect(getContractName('CALL', 'CALL_R_10_19.54_1712345678_5T_S0P_0')).toBe('Rise');
        expect(getContractName('PUT', 'PUT_R_10_19.54_1712345678_5T_S-12P_0')).toBe('Lower');
        expect(getContractName('DIGITDIFF')).toBe('Differs');
    });

    it('shows tick progress or time left', () => {
        expect(getRemaining({ tick_count: 5, ticks_passed: 3 }, 0)).toBe('3/5 ticks');
        expect(getRemaining({ date_expiry: 1000 }, 750)).toBe('4m 10s');
        expect(getRemaining({}, 0)).toBe('');
    });
});

describe('position mapping', () => {
    it('keeps earlier fields when an update omits them', () => {
        const first = toPosition({
            contract_id: 1,
            contract_type: 'CALL',
            buy_price: '1.00',
            profit: 0,
            currency: 'USD',
        });
        const next = toPosition({ contract_id: 1, profit: '0.45', bid_price: '1.45', is_valid_to_sell: 1 }, first);
        expect(next).toMatchObject({
            contract_type: 'CALL',
            buy_price: 1,
            profit: 0.45,
            bid_price: 1.45,
            is_valid_to_sell: true,
        });
    });

    it('computes closed profit from the profit table', () => {
        const row = toClosedPosition(
            { contract_id: 2, buy_price: '1.00', sell_price: '1.95', purchase_time: 1, sell_time: 2 },
            'USD'
        );
        expect(row.profit).toBeCloseTo(0.95);
    });
});

describe('purchase tracking', () => {
    it('tracks a bought contract live and moves it to Closed when it settles', async () => {
        jest.useFakeTimers();
        const { manual_trader_store: store } = jest.requireActual(
            '../manual-trader-store'
        ) as typeof import('../manual-trader-store');
        runInAction(() => {
            store.accounts = [
                { account_id: 'D1', currency: 'USD', account_type: 'demo', status: 'active', balance: 10 },
            ];
        });

        await store.buy(
            {
                amount: 1,
                basis: 'stake',
                contract_type: 'CALL',
                currency: 'USD',
                duration: 5,
                duration_unit: 't',
                underlying_symbol: 'R_10',
            },
            1,
            'Volatility 10 Index'
        );

        expect(sent.some(p => 'transaction' in p)).toBe(true);
        expect(sent).toContainEqual({ proposal_open_contract: 1, contract_id: 42, subscribe: 1 });
        expect(store.open_positions).toHaveLength(1);
        expect(store.positions[0].display_name).toBe('Volatility 10 Index');

        streams.proposal_open_contract({
            proposal_open_contract: {
                contract_id: 42,
                profit: 0.3,
                bid_price: 1.3,
                is_valid_to_sell: 1,
                tick_count: 5,
                tick_stream: [1, 2],
            },
        });
        expect(store.positions[0]).toMatchObject({ profit: 0.3, ticks_passed: 2, is_valid_to_sell: true });

        streams.proposal_open_contract({
            proposal_open_contract: { contract_id: 42, profit: 0.95, sell_price: 1.95, is_sold: 1, status: 'won' },
        });
        expect(store.message).toContain('Won 0.95 USD');
        expect(store.closed[0]).toMatchObject({ contract_id: 42, profit: 0.95 });

        jest.advanceTimersByTime(5000);
        expect(store.positions).toHaveLength(0);
        jest.useRealTimers();
    });
});
