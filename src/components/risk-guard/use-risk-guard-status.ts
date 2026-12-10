import { transaction_elements } from '@/constants/transactions';
import { useStore } from '@/hooks/useStore';
import { evaluateRiskGuard, TGuardContract } from '@/utils/risk-guard';
import { risk_guard } from './risk-guard-state';

type TData = {
    run_id?: string;
    profit?: number;
    buy_price?: number;
    is_completed?: boolean;
    transaction_ids?: { buy?: number };
};

// Status of the current run (the contracts bought since Run was last pressed).
export const useRiskGuardStatus = () => {
    const { run_panel, transactions } = useStore();
    const contracts: TGuardContract[] = transactions.transactions
        .filter(t => t.type === transaction_elements.CONTRACT && typeof t.data === 'object')
        .map(t => t.data as TData)
        .filter(d => d.run_id && d.run_id === run_panel.run_id)
        .sort((a, b) => (a.transaction_ids?.buy ?? 0) - (b.transaction_ids?.buy ?? 0))
        .map(d => ({ profit: d.profit ?? 0, buy_price: d.buy_price ?? 0, is_completed: !!d.is_completed }));
    return evaluateRiskGuard(contracts, risk_guard.settings);
};
