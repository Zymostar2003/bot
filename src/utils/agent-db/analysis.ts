// Reads the tick database back: how accurate the future probabilities have been, which windows are
// shifting most, how each contract is balanced, and a CSV export of the rows.

import type { TDigitGroup } from '@/utils/agent/average-analysis';
import type { TMode } from '@/utils/signal-brain/brain';
import { DB_WINDOWS, TTickRecord } from './record';

export const GROUPS: TDigitGroup[] = ['evenodd', 'overunder', 'matchesdiffers'];
export const GROUP_NAME: Record<TDigitGroup, string> = {
    evenodd: 'Even/Odd',
    overunder: 'Over/Under',
    matchesdiffers: 'Matches/Differs',
};

export type TAccuracy = {
    /** Resolved rows counted. */
    n: number;
    /** Average future probability given (%), and how often the call actually won (%). */
    predicted: number;
    actual: number;
    /** Average fair chance (%) of those calls. */
    fair: number;
};

const empty = (): TAccuracy => ({ n: 0, predicted: 0, actual: 0, fair: 0 });

const finish = (sum: { n: number; p: number; a: number; f: number }): TAccuracy =>
    sum.n ? { n: sum.n, predicted: sum.p / sum.n, actual: (sum.a / sum.n) * 100, fair: sum.f / sum.n } : empty();

export type TAccuracyReport = Record<
    TDigitGroup,
    { all: TAccuracy; ready: TAccuracy; follow: TAccuracy; balance: TAccuracy }
>;

// How the AI node's future probabilities compare with what happened, per contract: over every
// resolved tick, over "ready" calls only, and split by follow / balance.
export const forecastAccuracy = (records: TTickRecord[]): TAccuracyReport => {
    const out = {} as TAccuracyReport;
    GROUPS.forEach(g => {
        const sums = {
            all: { n: 0, p: 0, a: 0, f: 0 },
            ready: { n: 0, p: 0, a: 0, f: 0 },
            follow: { n: 0, p: 0, a: 0, f: 0 },
            balance: { n: 0, p: 0, a: 0, f: 0 },
        };
        records.forEach(r => {
            const row = r.groups[g];
            if (!row || row.won === undefined) return;
            const add = (s: { n: number; p: number; a: number; f: number }) => {
                s.n += 1;
                s.p += row.chance;
                s.a += row.won ? 1 : 0;
                s.f += row.fair;
            };
            add(sums.all);
            add(sums[row.mode as TMode]);
            if (row.level === 'ready') add(sums.ready);
        });
        out[g] = {
            all: finish(sums.all),
            ready: finish(sums.ready),
            follow: finish(sums.follow),
            balance: finish(sums.balance),
        };
    });
    return out;
};

export type TWindowShift = {
    window: number;
    /** Average size of a share move per tick (pp). */
    avg_abs: number;
    /** The digit whose share moved most over the rows, and by how much in total (pp). */
    mover: number;
    moved: number;
};

// Per window, how much shares are moving and which digit moved most over `records` (oldest → newest
// or newest → oldest; only totals are used).
export const shiftSummary = (records: TTickRecord[]): TWindowShift[] =>
    DB_WINDOWS.map((window, w) => {
        const totals = new Array(10).fill(0);
        let abs = 0;
        let count = 0;
        records.forEach(r => {
            r.shifts[w]?.forEach((s, d) => {
                totals[d] += s;
                abs += Math.abs(s);
                count += 1;
            });
        });
        let mover = 0;
        totals.forEach((t, d) => {
            if (Math.abs(t) > Math.abs(totals[mover])) mover = d;
        });
        return { window, avg_abs: count ? abs / count : 0, mover, moved: totals[mover] };
    });

// How often the leading side changed hands over the rows (newest first), per contract.
export const leadChanges = (records: TTickRecord[]) =>
    GROUPS.reduce(
        (acc, g) => {
            let changes = 0;
            for (let i = 1; i < records.length; i++) {
                const a = records[i - 1].groups[g]?.lead;
                const b = records[i].groups[g]?.lead;
                if (a && b && a !== b) changes += 1;
            }
            acc[g] = changes;
            return acc;
        },
        {} as Record<TDigitGroup, number>
    );

const csvCell = (v: unknown) => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// One CSV line per tick: time, digit, the shares and shifts of every window, and per contract the
// balance, the call, its probability and whether it won.
export const toCsv = (records: TTickRecord[]) => {
    const head = ['time', 'symbol', 'quote', 'digit', 'next_digit'];
    DB_WINDOWS.forEach(w => {
        for (let d = 0; d < 10; d++) head.push(`share${w}_d${d}`);
    });
    DB_WINDOWS.forEach(w => {
        for (let d = 0; d < 10; d++) head.push(`shift${w}_d${d}`);
    });
    GROUPS.forEach(g =>
        head.push(
            `${g}_lead`,
            `${g}_lead_edge`,
            `${g}_phase`,
            `${g}_mode`,
            `${g}_call`,
            `${g}_level`,
            `${g}_probability`,
            `${g}_fair`,
            `${g}_won`
        )
    );
    const lines = records.map(r => {
        const row: unknown[] = [new Date(r.epoch * 1000).toISOString(), r.symbol, r.quote, r.digit, r.next_digit];
        DB_WINDOWS.forEach((_, w) => row.push(...(r.shares[w] ?? new Array(10).fill(''))));
        DB_WINDOWS.forEach((_, w) => row.push(...(r.shifts[w] ?? new Array(10).fill(''))));
        GROUPS.forEach(g => {
            const x = r.groups[g];
            row.push(x?.lead, x?.lead_edge, x?.phase, x?.mode, x?.call, x?.level, x?.chance, x?.fair, x?.won);
        });
        return row.map(csvCell).join(',');
    });
    return [head.join(','), ...lines].join('\n');
};
