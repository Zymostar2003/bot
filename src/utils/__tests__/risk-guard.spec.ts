import { DEFAULT_RISK_GUARD, evaluateRiskGuard } from '../risk-guard';

const win = (stake = 1) => ({ profit: stake * 0.95, buy_price: stake, is_completed: true });
const loss = (stake = 1) => ({ profit: -stake, buy_price: stake, is_completed: true });
const settings = {
    ...DEFAULT_RISK_GUARD,
    stop_loss: 5,
    take_profit: 3,
    max_consecutive_losses: 3,
    max_trades: 10,
    max_stake: 8,
};

describe('evaluateRiskGuard', () => {
    it('is quiet inside the limits', () => {
        expect(evaluateRiskGuard([win(), loss(), win()], settings).breach).toBeNull();
    });

    it('stops on the stop loss', () => {
        const s = evaluateRiskGuard([loss(2), win(1), loss(2), loss(2)], { ...settings, max_consecutive_losses: 0 });
        expect(s.breach).toMatch(/Stop loss/);
    });

    it('stops on take profit', () => {
        expect(evaluateRiskGuard([win(2), win(2)], settings).breach).toMatch(/Take profit/);
    });

    it('stops after too many losses in a row', () => {
        const s = evaluateRiskGuard([loss(), loss(), loss()], settings);
        expect(s.consecutive_losses).toBe(3);
        expect(s.breach).toMatch(/3 losses in a row/);
    });

    it('stops after the trade limit', () => {
        const trades = Array.from({ length: 10 }, (_, i) => (i % 2 ? win(0.1) : loss(0.1)));
        expect(evaluateRiskGuard(trades, settings).breach).toMatch(/10 trades/);
    });

    it('stops as soon as a stake above the maximum is bought, even while open', () => {
        const s = evaluateRiskGuard([loss(4), { profit: 0, buy_price: 16, is_completed: false }], settings);
        expect(s.breach).toMatch(/Stake 16.00/);
    });

    it('does nothing when switched off or a limit is 0', () => {
        expect(evaluateRiskGuard([loss(), loss(), loss()], { ...settings, enabled: false }).breach).toBeNull();
        expect(
            evaluateRiskGuard([loss(), loss(), loss()], { ...settings, max_consecutive_losses: 0 }).breach
        ).toBeNull();
    });
});
