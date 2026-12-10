export const MARTINGALE_DEFAULTS = Object.freeze({
    capital: 1000,
    stake_percent: 2,
    take_profit_multiple: 5,
    losses_in_row: 4,
    multiplier: 2,
});

export const MAX_LOSSES_IN_ROW = 10;

export type TMartingaleInputs = {
    capital: number;
    stake_percent: number;
    take_profit_multiple: number;
    losses_in_row: number;
    multiplier: number;
};

export type TMartingaleStep = { step: number; stake: number; total_lost: number };

export type TMartingaleResult = {
    stake: number;
    take_profit: number;
    stop_loss: number; // sum of the N losing stakes
    stop_loss_percent: number; // of capital
    steps: TMartingaleStep[];
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export const validateInputs = ({
    capital,
    stake_percent,
    take_profit_multiple,
    losses_in_row,
    multiplier,
}: TMartingaleInputs) => {
    const errors: Partial<Record<keyof TMartingaleInputs, string>> = {};
    if (!(capital > 0)) errors.capital = 'Enter a capital above 0.';
    if (!(stake_percent > 0 && stake_percent <= 100)) errors.stake_percent = 'Enter a stake between 0 and 100%.';
    if (!(take_profit_multiple > 0)) errors.take_profit_multiple = 'Enter a multiple above 0.';
    if (!(Number.isInteger(losses_in_row) && losses_in_row >= 1 && losses_in_row <= MAX_LOSSES_IN_ROW))
        errors.losses_in_row = `Enter a whole number from 1 to ${MAX_LOSSES_IN_ROW}.`;
    if (!(multiplier >= 1)) errors.multiplier = 'Enter a multiplier of 1 or more.';
    return errors;
};

// Stake after k losses is stake * multiplier^k. The stop loss covers exactly `losses_in_row` losing trades.
export const calculateMartingale = (inputs: TMartingaleInputs): TMartingaleResult => {
    const stake = round2((inputs.capital * inputs.stake_percent) / 100);
    let total_lost = 0;
    const steps = Array.from({ length: inputs.losses_in_row }, (_, index) => {
        const step_stake = round2(stake * inputs.multiplier ** index);
        total_lost = round2(total_lost + step_stake);
        return { step: index + 1, stake: step_stake, total_lost };
    });
    return {
        stake,
        take_profit: round2(stake * inputs.take_profit_multiple),
        stop_loss: total_lost,
        stop_loss_percent: inputs.capital > 0 ? (total_lost / inputs.capital) * 100 : 0,
        steps,
    };
};

// Risk presets for auto mode: the most of the capital a full losing streak may cost.
export const RISK_PRESETS = Object.freeze([
    { id: 'low', label: 'Low', max_loss_percent: 10 },
    { id: 'medium', label: 'Medium', max_loss_percent: 25 },
    { id: 'high', label: 'High', max_loss_percent: 50 },
] as const);

// Auto mode: the stake % at which `losses_in_row` losses (stakes growing by `multiplier`) cost exactly
// `max_loss_percent` of the capital. Floored to 2 decimals so rounding never pushes the loss above the limit.
export const stakePercentForMaxLoss = (max_loss_percent: number, losses_in_row: number, multiplier: number) => {
    if (!(max_loss_percent > 0) || !(losses_in_row >= 1) || !(multiplier >= 1)) return 0;
    let units = 0;
    for (let k = 0; k < losses_in_row; k++) units += multiplier ** k;
    return Math.floor((max_loss_percent / units) * 100) / 100;
};
