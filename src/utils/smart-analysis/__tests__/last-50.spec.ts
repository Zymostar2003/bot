import { TFullHistoryTick } from '@/utils/signal-engine/types';
import { buildLast50Stats } from '../last-50';

const history = (prices: number[]): TFullHistoryTick[] =>
    prices.map((price, i) => ({
        price,
        digit: Number(price.toFixed(2).slice(-1)),
        diff: i ? price - prices[i - 1] : 0,
        time: 1000 + i,
    }));

// One 3-tick contract: T0 is the entry spot, T3 the exit spot; T1 and T2 cross the entry both ways.
const contract = (exit: number) => buildLast50Stats(history([100.0, 99.8, 100.1, exit]), 'rise_fall', null, 3);

describe('Last 50, Rise/Fall over N ticks: exit TN against entry T0', () => {
    it('N=3 FALL: 99.5 < 100.0 wins Fall, 100.2 wins Rise, 100.0 is a tie that loses both', () => {
        expect(contract(99.5)?.nodes.map(n => [n.label, n.variant])).toEqual([['F', 'lose']]);
        expect(contract(99.5)).toMatchObject({ left_pct: 0, right_pct: 100, tick_count: 3 });
        expect(contract(100.2)?.nodes.map(n => n.label)).toEqual(['R']);
        expect(contract(100.2)).toMatchObject({ left_pct: 100, right_pct: 0 });
        expect(contract(100.0)?.nodes.map(n => [n.label, n.variant])).toEqual([['=', 'neutral']]);
        expect(contract(100.0)).toMatchObject({ left_pct: 0, right_pct: 0 });
    });

    it('N=3 RISE: never compares the exit with the tick just before it', () => {
        // T3 = 99.9 is above T2 = 99.8 (a one-tick rise) but below the entry 100.0: a Fall.
        const stats = buildLast50Stats(history([100.0, 100.2, 99.8, 99.9]), 'rise_fall', null, 3);
        expect(stats?.nodes.map(n => n.label)).toEqual(['F']);
        // T3 = 100.1 is below T2 = 100.3 (a one-tick fall) but above the entry: a Rise.
        const up = buildLast50Stats(history([100.0, 99.7, 100.3, 100.1]), 'rise_fall', null, 3);
        expect(up?.nodes.map(n => n.label)).toEqual(['R']);
    });

    it('over 5 ticks, a last tick against the trade still counts as a win while the exit beats the entry', () => {
        const rise = buildLast50Stats(history([100.0, 100.3, 100.5, 100.6, 100.8, 100.4]), 'rise_fall', null, 5);
        expect(rise?.nodes.map(n => n.label)).toEqual(['R']);
        const fall = buildLast50Stats(history([100.0, 99.7, 99.5, 99.4, 99.2, 99.6]), 'rise_fall', null, 5);
        expect(fall?.nodes.map(n => n.label)).toEqual(['F']);
    });

    it('scores separate contracts ending on the newest tick, and the node is the exit tick', () => {
        const ticks = history([7, 100.0, 99.8, 100.1, 99.5, 99.9, 99.0, 100.0]);
        const stats = buildLast50Stats(ticks, 'rise_fall', null, 3);
        // Contracts 1→4 (100.0 → 99.5, Fall) and 4→7 (99.5 → 100.0, Rise); tick 0 is left over.
        expect(stats?.nodes.map(n => n.label)).toEqual(['F', 'R']);
        expect(stats?.nodes.map(n => n.tick)).toEqual([ticks[4], ticks[7]]);
        expect(stats).toMatchObject({ left_pct: 50, right_pct: 50 });
    });

    it('treats a flat one-tick move as a tie, not a Rise', () => {
        const stats = buildLast50Stats(history([100, 100, 101, 100]), 'rise_fall', null, 1);
        expect(stats?.nodes.map(n => n.label)).toEqual(['=', 'R', 'F']);
        expect(stats).toMatchObject({ left_pct: 33, right_pct: 33, tick_count: 1 });
    });

    it('keeps the last 50 contracts, and waits for one whole contract', () => {
        const prices = Array.from({ length: 400 }, (_, i) => 100 + i * 0.01);
        expect(buildLast50Stats(history(prices), 'rise_fall', null, 5)?.nodes).toHaveLength(50);
        expect(buildLast50Stats(history([100, 101, 102]), 'rise_fall', null, 3)).toBeNull();
    });

    it('leaves digit contracts on each tick’s last digit, whatever the duration', () => {
        const stats = buildLast50Stats(history([100.02, 100.13, 100.24]), 'even_odd', null, 3);
        expect(stats?.nodes.map(n => n.label)).toEqual(['E', 'O', 'E']);
        expect(stats).toMatchObject({ left_label: 'EVEN', right_label: 'ODD' });
        expect(stats?.tick_count).toBeUndefined();
        expect(stats!.left_pct + stats!.right_pct).toBe(100);
    });
});
