import { getPricePrecision } from '../signal-engine-chart';

jest.mock('lightweight-charts', () => ({}));
jest.mock('@/hooks/useStore', () => ({ useStore: jest.fn() }));

const candle = (price: number) => ({ epoch: 1, open: price, high: price, low: price, close: price });

describe('getPricePrecision', () => {
    it('uses the market pip size even when prices end in zeros', () => {
        expect(getPricePrecision([candle(14473.9), candle(14472.7)], 3)).toBe(3);
    });

    it('never drops decimals the prices actually have', () => {
        expect(getPricePrecision([candle(1.08345), candle(1.0834)], 2)).toBe(5);
        expect(getPricePrecision([candle(14473.932)])).toBe(3);
    });

    it('shows at least 2 decimals', () => {
        expect(getPricePrecision([candle(100)], 0)).toBe(2);
    });
});
