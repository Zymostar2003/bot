import { convert, isDollarAccountCurrency } from '../currency';
import { calculateMartingale, MARTINGALE_DEFAULTS, stakePercentForMaxLoss, validateInputs } from '../martingale-utils';

describe('martingale-utils', () => {
    it('matches the defaults: 2% of 1000, 4 losses doubling', () => {
        const result = calculateMartingale(MARTINGALE_DEFAULTS);
        expect(result.stake).toBe(20);
        expect(result.take_profit).toBe(100);
        expect(result.steps.map(step => step.stake)).toEqual([20, 40, 80, 160]);
        expect(result.stop_loss).toBe(300);
        expect(result.stop_loss_percent).toBe(30);
    });

    it('handles a multiplier of 1 (flat staking)', () => {
        const result = calculateMartingale({ ...MARTINGALE_DEFAULTS, multiplier: 1, losses_in_row: 3 });
        expect(result.stop_loss).toBe(60);
    });

    it('rejects out-of-range inputs', () => {
        expect(validateInputs({ ...MARTINGALE_DEFAULTS, losses_in_row: 11 })).toHaveProperty('losses_in_row');
        expect(validateInputs({ ...MARTINGALE_DEFAULTS, losses_in_row: 2.5 })).toHaveProperty('losses_in_row');
        expect(validateInputs({ ...MARTINGALE_DEFAULTS, capital: 0 })).toHaveProperty('capital');
        expect(validateInputs({ ...MARTINGALE_DEFAULTS, multiplier: 0.5 })).toHaveProperty('multiplier');
        expect(validateInputs(MARTINGALE_DEFAULTS)).toEqual({});
    });
});

describe('currency', () => {
    it('converts between USDT and KES at the given rate', () => {
        expect(convert(10, 'USDT', 'KES', 130)).toBe(1300);
        expect(convert(1300, 'KES', 'USDT', 130)).toBe(10);
        expect(convert(5, 'KES', 'KES', 130)).toBe(5);
    });

    it('only treats dollar accounts as USDT-compatible', () => {
        expect(isDollarAccountCurrency('USD')).toBe(true);
        expect(isDollarAccountCurrency('eUSDT')).toBe(true);
        expect(isDollarAccountCurrency('EUR')).toBe(false);
    });
});

describe('auto risk', () => {
    it('sizes the stake so the losing streak stays within the limit', () => {
        // 4 losses doubling = 1+2+4+8 = 15 units; 30% / 15 = 2%
        expect(stakePercentForMaxLoss(30, 4, 2)).toBe(2);
        const pct = stakePercentForMaxLoss(25, 6, 2.1);
        const result = calculateMartingale({
            ...MARTINGALE_DEFAULTS,
            stake_percent: pct,
            losses_in_row: 6,
            multiplier: 2.1,
        });
        expect(result.stop_loss_percent).toBeLessThanOrEqual(25);
        expect(result.stop_loss_percent).toBeGreaterThan(24);
    });

    it('returns 0 for invalid inputs', () => {
        expect(stakePercentForMaxLoss(0, 4, 2)).toBe(0);
        expect(stakePercentForMaxLoss(10, 0, 2)).toBe(0);
    });
});
