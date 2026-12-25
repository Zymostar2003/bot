import { TFullHistoryTick } from '@/utils/signal-engine/types';

// Faithful port of the reference's 4 category dropdown values (index-335-black-bars.html,
// lines 4502-4505: #sa-cat-select options) and saActiveCat/saActiveType globals (lines
// 10868-10869).
export type TSaCategory = 'volatility' | 'crash_boom' | 'step' | 'jump';

export type TSaContractType = 'rise_fall' | 'even_odd' | 'over_under' | 'matches_differs';

export type TSaView = 'digits' | 'atoms' | 'worm';

export type TDigitRankTier = 'top' | 'second' | 'second_bottom' | 'bottom' | 'none';

export type TDigitRank = {
    digit: number;
    pct: number;
    tier: TDigitRankTier;
};

type TLast50NodeVariant = 'win' | 'lose' | 'neutral';

export type TLast50Node = {
    tick: TFullHistoryTick;
    label: string;
    variant: TLast50NodeVariant;
};

export type TLast50Stats = {
    left_label: string;
    left_pct: number;
    right_label: string;
    right_pct: number;
    nodes: TLast50Node[];
    /** Rise/Fall only: the contract length N each node is scored over (its exit tick against the tick N before). */
    tick_count?: number;
};
