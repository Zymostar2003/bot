import { getPricePrecision, getScaleMargins } from '../signal-engine-chart';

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

describe('getScaleMargins', () => {
    it('stretches and squeezes the candles around the default margins', () => {
        expect(getScaleMargins(1)).toEqual({ top: 0.2, bottom: 0.1 });
        const stretched = getScaleMargins(0.5);
        expect(stretched.top).toBeCloseTo(0.1);
        expect(stretched.bottom).toBeCloseTo(0.05);
    });

    it('keeps the candles below the digit circles', () => {
        expect(getScaleMargins(1, 0.4).top).toBeCloseTo(0.4);
        expect(getScaleMargins(0.2, 0.4).top).toBeCloseTo(0.4);
    });

    it('always leaves room for the candles', () => {
        const { top, bottom } = getScaleMargins(4, 0.5);
        expect(top + bottom).toBeLessThanOrEqual(0.9 + 1e-9);
    });
});
