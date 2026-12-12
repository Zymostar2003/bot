import { allWindowPcts } from '@/utils/agent/digit-windows';
import { analyseBrain } from '@/utils/signal-brain/brain';
import { forecastAccuracy, leadChanges, shiftSummary, toCsv } from '../analysis';
import { buildRecord, DB_WINDOWS, resolveRecord, TTickRecord } from '../record';
import { TickRecorder } from '../recorder';
import { createMemoryStore } from '../store';

const rng = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};
const fairDigits = (n: number, seed = 1) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => Math.floor(r() * 10));
};
const pctsOf = (digits: number[]) => {
    const all = allWindowPcts(digits);
    return DB_WINDOWS.map(w => all[w]);
};
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('agent database', () => {
    const digits = fairDigits(1300);
    const report = analyseBrain({ digits: digits.slice(0, 1200) });

    it('records every window share, the shift since the last tick and each contract’s call', () => {
        const before = pctsOf(digits.slice(0, 1199));
        const now = pctsOf(digits.slice(0, 1200));
        const r = buildRecord({
            symbol: 'R_10',
            epoch: 100,
            quote: 1234.56,
            digit: digits[1199],
            window_pcts: now,
            previous_pcts: before,
            report,
        });
        expect(r.id).toBe('R_10:100');
        expect(r.shares).toHaveLength(DB_WINDOWS.length);
        r.shares.forEach(row => expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0));
        expect(r.shifts[4][digits[1199]]).toBeGreaterThan(0); // the new digit gained share in the 50 window
        expect(Object.keys(r.groups).sort()).toEqual(['evenodd', 'matchesdiffers', 'overunder']);
        const eo = r.groups.evenodd!;
        expect(['Even', 'Odd']).toContain(eo.call);
        expect(eo.fair).toBe(50);
        expect(eo.won).toBeUndefined();

        const resolved = resolveRecord(r, 4);
        expect(resolved.next_digit).toBe(4);
        expect(resolved.groups.evenodd!.won).toBe(eo.call === 'Even');
    });

    it('resolves the previous row on each new tick and keeps the newest rows', async () => {
        const store = createMemoryStore();
        const recorder = new TickRecorder('R_10', store);
        await flush();
        for (let i = 1100; i < 1130; i++) {
            const d = digits.slice(0, i + 1);
            recorder.record({ epoch: i, quote: i, digit: d[d.length - 1], window_pcts: pctsOf(d), report });
        }
        expect(recorder.record({ epoch: 1129, quote: 0, digit: 0, window_pcts: pctsOf(digits), report })).toBeNull();
        expect(await store.count('R_10')).toBe(30);
        const rows = await store.recent('R_10', 100);
        expect(rows[0].epoch).toBe(1129);
        expect(rows[0].next_digit).toBeUndefined();
        expect(rows[1].next_digit).toBe(digits[1129]);
        expect(rows.slice(1).every(r => r.groups.evenodd?.won !== undefined)).toBe(true);
        expect(recorder.recent[1].next_digit).toBe(digits[1129]);

        // A new visit picks the stored rows back up.
        const again = new TickRecorder('R_10', store);
        await flush();
        expect(again.recent).toHaveLength(30);
        await again.clear();
        expect(await store.count('R_10')).toBe(0);
    });

    it('caps the memory store at max rows, dropping the oldest', async () => {
        const store = createMemoryStore(5);
        const base = buildRecord({
            symbol: 'X',
            epoch: 0,
            quote: 0,
            digit: 0,
            window_pcts: pctsOf(digits),
            previous_pcts: null,
            report: null,
        });
        for (let i = 0; i < 8; i++) await store.put({ ...base, id: `X:${i}`, epoch: i });
        expect(await store.count()).toBe(5);
        expect((await store.recent('X', 10)).map(r => r.epoch)).toEqual([7, 6, 5, 4, 3]);
    });

    it('measures forecast accuracy, window shifts and lead changes, and exports CSV', () => {
        const records: TTickRecord[] = [];
        let prev: number[][] | null = null;
        for (let i = 1100; i < 1300; i++) {
            const d = digits.slice(0, i + 1);
            const pcts = pctsOf(d);
            const r = buildRecord({
                symbol: 'R_10',
                epoch: i,
                quote: i,
                digit: d[d.length - 1],
                window_pcts: pcts,
                previous_pcts: prev,
                report,
            });
            records.unshift(i < 1299 ? resolveRecord(r, digits[i + 1]) : r);
            prev = pcts;
        }
        const acc = forecastAccuracy(records);
        expect(acc.evenodd.all.n).toBe(199);
        expect(acc.evenodd.all.fair).toBe(50);
        expect(acc.evenodd.all.actual).toBeGreaterThan(30);
        expect(acc.evenodd.all.actual).toBeLessThan(70);

        const shifts = shiftSummary(records);
        expect(shifts.map(s => s.window)).toEqual([...DB_WINDOWS]);
        // Short windows move more per tick than long ones.
        expect(shifts[4].avg_abs).toBeGreaterThan(shifts[0].avg_abs);
        expect(leadChanges(records).evenodd).toBe(0); // one report for every row: the lead never changes

        const csv = toCsv(records.slice(0, 3)).split('\n');
        expect(csv).toHaveLength(4);
        const head = csv[0].split(',');
        expect(head).toContain('share1000_d0');
        expect(head).toContain('shift50_d9');
        expect(head).toContain('evenodd_probability');
        expect(csv[1].split(',')).toHaveLength(head.length);
    });
});
