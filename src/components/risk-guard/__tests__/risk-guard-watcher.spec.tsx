import { render, screen } from '@testing-library/react';
import { risk_guard } from '../risk-guard-state';
import RiskGuardWatcher from '../risk-guard-watcher';

const run_panel = { is_running: true, run_id: 'run-1', onStopButtonClick: jest.fn() };
let transactions: { type: string; data: object }[] = [];
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ run_panel, transactions: { transactions } }),
}));

const contract = (buy: number, profit: number, run_id = 'run-1') => ({
    type: 'contract',
    data: { run_id, profit, buy_price: 1, is_completed: true, transaction_ids: { buy } },
});

describe('RiskGuardWatcher', () => {
    beforeEach(() => {
        risk_guard.update({
            enabled: true,
            max_consecutive_losses: 3,
            stop_loss: 0,
            take_profit: 0,
            max_trades: 0,
            max_stake: 0,
        });
        risk_guard.setLastStop(null);
        run_panel.onStopButtonClick.mockClear();
    });

    it('stops the running bot once a limit is crossed and says why', () => {
        transactions = [contract(3, -1), contract(2, -1), contract(1, -1), contract(0, -5, 'old-run')];
        render(<RiskGuardWatcher />);
        expect(run_panel.onStopButtonClick).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent('3 losses in a row');
    });

    it('ignores earlier runs and stays quiet inside the limits', () => {
        transactions = [contract(2, 0.95), contract(1, -1), contract(0, -1, 'old-run')];
        render(<RiskGuardWatcher />);
        expect(run_panel.onStopButtonClick).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});
