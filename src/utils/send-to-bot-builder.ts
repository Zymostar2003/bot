import { DBOT_TABS } from '@/constants/bot-contents';
import type RootStore from '@/stores/root-store';
import { CT_NEEDS_PREDICTION, CT_TO_TRADETYPE } from '@/utils/scanner/constants';
import { TContractType } from '@/utils/scanner/types';

export type TBotBuilderValues = {
    symbol?: string;
    contract_type?: TContractType;
    digit?: number;
    stake?: number;
    martingale_size?: number;
    take_profit?: number;
    stop_loss?: number;
};

// Used when neither the caller nor an earlier Quick Strategy run gave a value.
const DEFAULTS = { duration: 1, durationtype: 't', stake: 1, size: 2, profit: 10, loss: 25 };

const pick = <T>(...values: (T | undefined | null | '')[]) =>
    values.find(value => value !== undefined && value !== null && value !== '') as T | undefined;

// Builds the Quick Strategy Martingale bot from these values and opens it in Bot Builder, without starting it.
// Values not given keep what the last Quick Strategy used, so a Risk Calculator stake goes onto the same market.
export const sendToBotBuilder = async (root_store: RootStore, values: TBotBuilderValues) => {
    const { quick_strategy, dashboard } = root_store;
    const previous = quick_strategy.form_data as Record<string, unknown>;
    const contract_type = pick<TContractType>(values.contract_type, previous.type as TContractType) ?? 'CALL';
    const tradetype = CT_TO_TRADETYPE[contract_type] ?? pick<string>(previous.tradetype as string) ?? 'callput';
    const needs_digit = CT_NEEDS_PREDICTION[contract_type] ?? false;
    const digit = pick<number>(values.digit, previous.last_digit_prediction as number) ?? 5;

    const form_data = {
        ...quick_strategy.form_data,
        symbol: pick<string>(values.symbol, previous.symbol as string),
        tradetype,
        type: contract_type,
        durationtype: pick<string>(previous.durationtype as string) ?? DEFAULTS.durationtype,
        duration: pick<number>(previous.duration as number) ?? DEFAULTS.duration,
        stake: pick<number>(values.stake, previous.stake as number) ?? DEFAULTS.stake,
        size: pick<number>(values.martingale_size, previous.size as number) ?? DEFAULTS.size,
        profit: pick<number>(values.take_profit, previous.profit as number) ?? DEFAULTS.profit,
        loss: pick<number>(values.stop_loss, previous.loss as number) ?? DEFAULTS.loss,
        ...(needs_digit ? { last_digit_prediction: digit } : {}),
        action: 'EDIT',
    };

    quick_strategy.setSelectedStrategy('MARTINGALE');
    quick_strategy.form_data = form_data as typeof quick_strategy.form_data;
    dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
    await quick_strategy.onSubmit(quick_strategy.form_data);
};
