// One row of the Agent's tick database: everything the Agent knew at one tick, and (filled in on
// the next tick) what happened next.
//
//  - shares: each digit's share (%) of every rolling window (1000, 500, 300, 100, 50).
//  - shifts: how much each of those shares moved since the previous tick (percentage points).
//  - groups: per digit contract (Even/Odd, Over/Under, Matches/Differs), how the market is balanced
//    (which side leads, by how much, rising or fading, follow or balance) and the AI node's call with
//    its future probability (the calibrated chance that the call wins on the next tick).
//  - next_digit / won: filled in when the next tick arrives, so every forecast can be checked.
//
// Numbers are rounded (shares to 0.1, shifts to 0.01) to keep rows small.

import type { TDigitGroup } from '@/utils/agent/average-analysis';
import { signalText } from '@/utils/agent/average-analysis';
import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import type { TBrainLevel, TBrainReport, TMode, TPhase } from '@/utils/signal-brain/brain';
import { isWin } from '@/utils/signal-brain/brain';

export const DB_WINDOWS = [1000, 500, 300, 100, 50] as const;
export type TDbWindow = (typeof DB_WINDOWS)[number];

export type TGroupRow = {
    /** The side that leads on the Av averages, e.g. "Odd", "Over 3". */
    lead: string;
    /** How far the leader is above its fair chance (pp). */
    lead_edge: number;
    phase: TPhase;
    mode: TMode;
    /** The AI node's call, e.g. "Even" (the other side when it expects the market to balance). */
    call: string;
    contract: TDigitContract;
    barrier: number | null;
    level: TBrainLevel;
    /** Future probability (%) the AI node gives the call for the next tick, and its fair chance. */
    chance: number;
    fair: number;
    consensus: number;
    /** Filled on the next tick. */
    won?: boolean;
};

export type TTickRecord = {
    /** `${symbol}:${epoch}` */
    id: string;
    symbol: string;
    epoch: number;
    quote: number;
    digit: number;
    /** shares[w][d]: share (%) of digit d in window DB_WINDOWS[w]. */
    shares: number[][];
    /** shifts[w][d]: change in that share since the previous tick (pp). */
    shifts: number[][];
    groups: Partial<Record<TDigitGroup, TGroupRow>>;
    next_digit?: number;
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

export const shiftsBetween = (now: number[][], before: number[][] | null): number[][] =>
    now.map((row, w) => row.map((v, d) => r2(before ? v - (before[w]?.[d] ?? v) : 0)));

export type TRecordInput = {
    symbol: string;
    epoch: number;
    quote: number;
    digit: number;
    /** Each window's shares, in DB_WINDOWS order. */
    window_pcts: number[][];
    /** The previous tick's shares, for the shifts. */
    previous_pcts: number[][] | null;
    report: TBrainReport | null;
};

export const buildRecord = ({
    symbol,
    epoch,
    quote,
    digit,
    window_pcts,
    previous_pcts,
    report,
}: TRecordInput): TTickRecord => {
    const groups: TTickRecord['groups'] = {};
    report?.picks.forEach(p => {
        groups[p.group] = {
            lead: signalText(p.av),
            lead_edge: r1(p.av.edge),
            phase: p.forecast.phase,
            mode: p.forecast.mode,
            call: signalText(p),
            contract: p.contract,
            barrier: p.barrier,
            level: p.level,
            chance: r1(p.chance),
            fair: p.fair,
            consensus: r2(p.consensus),
        };
    });
    return {
        id: `${symbol}:${epoch}`,
        symbol,
        epoch,
        quote,
        digit,
        shares: window_pcts.map(row => row.map(r1)),
        shifts: shiftsBetween(window_pcts, previous_pcts),
        groups,
    };
};

// Fills in what happened on the tick after `record`.
export const resolveRecord = (record: TTickRecord, next_digit: number): TTickRecord => {
    const groups: TTickRecord['groups'] = {};
    (Object.keys(record.groups) as TDigitGroup[]).forEach(g => {
        const row = record.groups[g];
        if (row) groups[g] = { ...row, won: isWin(row, next_digit) };
    });
    return { ...record, next_digit, groups };
};
