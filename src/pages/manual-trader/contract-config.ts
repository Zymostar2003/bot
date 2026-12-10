import { TAppIconName } from '@/components/shared/app-icon';

// The fixed-payout DTrader trade types: each has two sides, bought by stake.
export type TTradeType =
    | 'rise_fall'
    | 'higher_lower'
    | 'touch_no_touch'
    | 'matches_differs'
    | 'even_odd'
    | 'over_under';
export type TContractType =
    | 'CALL'
    | 'PUT'
    | 'ONETOUCH'
    | 'NOTOUCH'
    | 'DIGITMATCH'
    | 'DIGITDIFF'
    | 'DIGITEVEN'
    | 'DIGITODD'
    | 'DIGITOVER'
    | 'DIGITUNDER';
export type TDurationUnit = 't' | 's' | 'm' | 'h' | 'd';
export type TBarrierKind = 'none' | 'digit' | 'price';

export const STAKE_LIMITS = Object.freeze({ MIN: 0.35, MAX: 100, DEFAULT: 1 });

type TTradeTypeConfig = {
    label: string;
    icon: TAppIconName;
    contracts: [TContractType, TContractType];
    contract_labels: [string, string];
    barrier: TBarrierKind;
};

export const TRADE_TYPES: Record<TTradeType, TTradeTypeConfig> = {
    rise_fall: {
        label: 'Rise/Fall',
        icon: 'trend-up',
        contracts: ['CALL', 'PUT'],
        contract_labels: ['Rise', 'Fall'],
        barrier: 'none',
    },
    higher_lower: {
        label: 'Higher/Lower',
        icon: 'arrows-up-down',
        contracts: ['CALL', 'PUT'],
        contract_labels: ['Higher', 'Lower'],
        barrier: 'price',
    },
    touch_no_touch: {
        label: 'Touch/No Touch',
        icon: 'target',
        contracts: ['ONETOUCH', 'NOTOUCH'],
        contract_labels: ['Touch', 'No Touch'],
        barrier: 'price',
    },
    matches_differs: {
        label: 'Matches/Differs',
        icon: 'crosshair',
        contracts: ['DIGITMATCH', 'DIGITDIFF'],
        contract_labels: ['Matches', 'Differs'],
        barrier: 'digit',
    },
    even_odd: {
        label: 'Even/Odd',
        icon: 'hash',
        contracts: ['DIGITEVEN', 'DIGITODD'],
        contract_labels: ['Even', 'Odd'],
        barrier: 'none',
    },
    over_under: {
        label: 'Over/Under',
        icon: 'arrow-up-circle',
        contracts: ['DIGITOVER', 'DIGITUNDER'],
        contract_labels: ['Over', 'Under'],
        barrier: 'digit',
    },
};

export const TRADE_TYPE_ORDER = Object.keys(TRADE_TYPES) as TTradeType[];

// Fallback limits, used until contracts_for says what the market allows.
export const DURATION_LIMITS: Record<TDurationUnit, { min: number; max: number; label: string }> = {
    t: { min: 1, max: 10, label: 'Ticks' },
    s: { min: 15, max: 86400, label: 'Seconds' },
    m: { min: 1, max: 1440, label: 'Minutes' },
    h: { min: 1, max: 24, label: 'Hours' },
    d: { min: 1, max: 365, label: 'Days' },
};

// Over 9 and Under 0 can never win, so the API rejects them.
export const getBarrierRange = (contract_type: TContractType) => {
    if (contract_type === 'DIGITOVER') return { min: 0, max: 8 };
    if (contract_type === 'DIGITUNDER') return { min: 1, max: 9 };
    return { min: 0, max: 9 };
};

export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export const isStakeValid = (stake: number) =>
    Number.isFinite(stake) && stake >= STAKE_LIMITS.MIN && stake <= STAKE_LIMITS.MAX;

export type TProposalParams = {
    amount: number;
    basis: 'stake';
    contract_type: TContractType;
    currency: string;
    duration: number;
    duration_unit: TDurationUnit;
    underlying_symbol: string;
    barrier?: string;
};

export const buildProposalParams = ({
    stake,
    contract_type,
    currency,
    duration,
    duration_unit,
    symbol,
    barrier,
}: {
    stake: number;
    contract_type: TContractType;
    currency: string;
    duration: number;
    duration_unit: TDurationUnit;
    symbol: string;
    barrier: number | string;
}): TProposalParams => ({
    amount: stake,
    basis: 'stake',
    contract_type,
    currency,
    duration,
    duration_unit,
    underlying_symbol: symbol,
    // Digit prediction or price barrier goes in `barrier` as a string (proposal schema). Rise/Fall and
    // Even/Odd send none; an empty price barrier is left out too.
    ...(barrier !== '' &&
    barrier !== undefined &&
    barrier !== null &&
    contract_type !== 'DIGITEVEN' &&
    contract_type !== 'DIGITODD'
        ? { barrier: String(barrier) }
        : {}),
});
