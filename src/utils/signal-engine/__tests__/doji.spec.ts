import { canFindDoji, dojiLevelSeries, dojiWickTips, findDoji, isDoji } from '../doji';

const HALF_HOUR = 1800;
const T0 = 1_700_000_000 - (1_700_000_000 % HALF_HOUR); // a half-hour boundary

// 1-minute candles for one half hour, open → close, with the high and low reached on the given minutes.
const halfHour = (start: number, { open, close, high, low, high_at = 10, low_at = 20 }: Record<string, number>) =>
    Array.from({ length: 30 }, (_, m) => {
        const mid = open + ((close - open) * m) / 29;
        return {
            epoch: start + m * 60,
            open: m === 0 ? open : mid,
            close: m === 29 ? close : mid,
            high: m === high_at ? high : mid + 0.01,
            low: m === low_at ? low : mid - 0.01,
        };
    });

describe('30-minute doji', () => {
    it('is a doji when the body is at most 10% of the range', () => {
        expect(isDoji({ open: 100, close: 100.05, high: 101, low: 99 })).toBe(true); // 2.5%
        expect(isDoji({ open: 100, close: 100.2, high: 101, low: 99 })).toBe(true); // 10%
        expect(isDoji({ open: 100, close: 100.3, high: 101, low: 99 })).toBe(false); // 15%
        expect(isDoji({ open: 100, close: 100, high: 100, low: 100 })).toBe(false); // no range
    });

    it('works on time frames that divide 30 minutes', () => {
        [60, 120, 180, 300, 600, 900, 1800].forEach(g => expect(canFindDoji(g)).toBe(true));
        [3600, 14400, 86400].forEach(g => expect(canFindDoji(g)).toBe(false));
        expect(findDoji(halfHour(T0, { open: 100, close: 100, high: 101, low: 99 }), 3600)).toEqual([]);
    });

    it('finds the doji half hours from 1-minute candles, with their open, close and wick tips', () => {
        const candles = [
            ...halfHour(T0, { open: 100, close: 100.04, high: 101, low: 99, high_at: 7, low_at: 22 }), // doji
            ...halfHour(T0 + HALF_HOUR, { open: 100, close: 101, high: 101.2, low: 99.9 }), // strong candle
            ...halfHour(T0 + 2 * HALF_HOUR, { open: 101, close: 100.98, high: 101.5, low: 100.5, high_at: 0 }), // doji
            ...halfHour(T0 + 3 * HALF_HOUR, { open: 101, close: 101, high: 102, low: 100 }).slice(0, 12), // forming
        ];

        const doji = findDoji(candles, 60);

        expect(doji.map(d => d.frame_start)).toEqual([T0, T0 + 2 * HALF_HOUR]);
        expect(doji[0]).toMatchObject({
            open: 100,
            close: 100.04,
            high: 101,
            low: 99,
            high_time: T0 + 7 * 60,
            low_time: T0 + 22 * 60,
        });
        expect(doji[0].candle_times).toHaveLength(30);
        expect(doji[0].body_share).toBeCloseTo(0.02, 5);
        expect(doji[1]).toMatchObject({ open: 101, close: 100.98, high_time: T0 + 2 * HALF_HOUR });
    });

    it('leaves out a half hour whose start is missing from the history', () => {
        const candles = halfHour(T0, { open: 100, close: 100, high: 101, low: 99 }).slice(5);
        expect(
            findDoji([...candles, ...halfHour(T0 + HALF_HOUR, { open: 100, close: 103, high: 103, low: 100 })], 60)
        ).toEqual([]);
    });

    it('reads 30-minute candles directly on the 30-minute chart', () => {
        const candles = [
            { epoch: T0, open: 100, close: 100.01, high: 100.5, low: 99.5 },
            { epoch: T0 + HALF_HOUR, open: 100, close: 101, high: 101.1, low: 99.9 },
            { epoch: T0 + 2 * HALF_HOUR, open: 101, close: 101, high: 101.4, low: 100.6 }, // forming: left out
        ];
        const doji = findDoji(candles, 1800);
        expect(doji).toHaveLength(1);
        expect(doji[0]).toMatchObject({ frame_start: T0, high_time: T0, low_time: T0, candle_times: [T0] });
    });

    it('colours only the segments inside each doji, hiding the joins between them', () => {
        const candles = [
            ...halfHour(T0, { open: 100, close: 100, high: 101, low: 99 }),
            ...halfHour(T0 + HALF_HOUR, { open: 100, close: 100.05, high: 100.8, low: 99.5 }),
            ...halfHour(T0 + 2 * HALF_HOUR, { open: 100, close: 103, high: 103, low: 100 }),
        ];
        const doji = findDoji(candles, 60);
        expect(doji).toHaveLength(2);

        const open = dojiLevelSeries(doji, candles, 'open', 'blue');
        expect(open).toHaveLength(90);
        // Both doji sit at 100: coloured up to their last minute, which starts a hidden segment.
        expect(open.slice(0, 29).every(p => p.value === 100 && p.color === 'blue')).toBe(true);
        expect(open[29]).toMatchObject({ value: 100, color: 'transparent' });
        expect(open.slice(30, 59).every(p => p.value === 100 && p.color === 'blue')).toBe(true);
        expect(open[59].color).toBe('transparent');
        // Outside a doji: hidden, on the candle's own close.
        expect(open.slice(60).every((p, i) => p.color === 'transparent' && p.value === candles[60 + i].close)).toBe(
            true
        );

        // One candle per doji (30-minute chart): the doji candle itself is coloured, shown as a dot.
        const single = dojiLevelSeries([doji[0]], [{ epoch: T0, close: 100 }], 'close', 'pink', true);
        expect(single).toEqual([{ time: T0, value: 100, color: 'pink' }]);

        const tips = dojiWickTips(doji);
        expect(tips.highs).toEqual([
            { time: T0 + 600, value: 101 },
            { time: T0 + HALF_HOUR + 600, value: 100.8 },
        ]);
        expect(tips.lows.map(p => p.value)).toEqual([99, 99.5]);
    });
});
