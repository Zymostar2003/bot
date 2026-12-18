import {
    DOJI_AVERAGE_PERIOD,
    dojiAverages,
    dojiFrameSeconds,
    findDojiCrosses,
    tallyDojiCrosses,
    TDojiAveragePoint,
} from '../doji-averages';
import { TCandle } from '../types';

const HALF_HOUR = 1800;
const T0 = 1_700_000_000 - (1_700_000_000 % HALF_HOUR);

const candle = (epoch: number, open: number, close: number): TCandle => ({
    epoch,
    open,
    close,
    high: Math.max(open, close),
    low: Math.min(open, close),
});

// Seeded random numbers, so a failure can be replayed.
const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
};

// One-minute candles that walk from 100, starting `offset` minutes into a half hour.
const minuteCandles = (count: number, seed: number, offset = 0): TCandle[] => {
    const next = random(seed);
    const list: TCandle[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
        const open = price;
        price = Math.round((price + (next() - 0.5) * 2) * 100) / 100;
        list.push(candle(T0 + (offset + i) * 60, open, price));
    }
    return list;
};

// The same averages worked out the long way: build each 30-minute candle up to this chart candle, then average.
const slowAverages = (candles: TCandle[], period: number): TDojiAveragePoint[] => {
    const result: TDojiAveragePoint[] = [];
    candles.forEach((c, i) => {
        const seen = candles.slice(0, i + 1);
        const frames = new Map<number, TCandle[]>();
        seen.forEach(s => {
            const start = s.epoch - (s.epoch % HALF_HOUR);
            frames.set(start, [...(frames.get(start) ?? []), s]);
        });
        const whole = [...frames.entries()]
            .filter(([start, list]) => list[0].epoch === start)
            .map(([, list]) => ({ open: list[0].open, close: list[list.length - 1].close }));
        const current_start = c.epoch - (c.epoch % HALF_HOUR);
        if (frames.get(current_start)?.[0].epoch !== current_start || whole.length < period) return;
        const window = whole.slice(-period);
        result.push({
            time: c.epoch,
            open: window.reduce((sum, f) => sum + f.open, 0) / period,
            close: window.reduce((sum, f) => sum + f.close, 0) / period,
        });
    });
    return result;
};

describe('doji averages', () => {
    it('builds on 30-minute candles on time frames that divide it, and on the chart candles otherwise', () => {
        expect([60, 120, 180, 300, 600, 900, 1800].map(dojiFrameSeconds)).toEqual(Array(7).fill(HALF_HOUR));
        expect([3600, 7200, 86400].map(dojiFrameSeconds)).toEqual([3600, 7200, 86400]);
    });

    it('averages the opens and the closes of the last half hours', () => {
        const candles = [candle(T0, 10, 12), candle(T0 + HALF_HOUR, 12, 11), candle(T0 + 2 * HALF_HOUR, 11, 15)];
        expect(dojiAverages(candles, HALF_HOUR, 2)).toEqual([
            { time: T0 + HALF_HOUR, open: 11, close: 11.5 },
            { time: T0 + 2 * HALF_HOUR, open: 11.5, close: 13 },
        ]);
    });

    it('counts the half hour still forming with its open and the latest close', () => {
        // Half hour 1: 10 → 14. Half hour 2 opens at 14, then 16 and 13 one-minute closes so far.
        const minutes = [
            candle(T0, 10, 12),
            candle(T0 + 29 * 60, 12, 14),
            candle(T0 + HALF_HOUR, 14, 16),
            candle(T0 + HALF_HOUR + 60, 16, 13),
        ];
        expect(dojiAverages(minutes, 60, 2)).toEqual([
            { time: T0 + HALF_HOUR, open: 12, close: 15 },
            { time: T0 + HALF_HOUR + 60, open: 12, close: 13.5 },
        ]);
    });

    it('matches the averages worked out the long way, starting mid half hour', () => {
        for (let seed = 1; seed <= 10; seed++) {
            const candles = minuteCandles(400, seed, seed * 3);
            const fast = dojiAverages(candles, 60, 4);
            const slow = slowAverages(candles, 4);
            expect(fast.length).toBe(slow.length);
            fast.forEach((p, i) => {
                expect(p.time).toBe(slow[i].time);
                expect(p.open).toBeCloseTo(slow[i].open, 9);
                expect(p.close).toBeCloseTo(slow[i].close, 9);
            });
        }
    });

    it(`waits for ${DOJI_AVERAGE_PERIOD} half hours by default`, () => {
        const candles = minuteCandles(30 * DOJI_AVERAGE_PERIOD, 7);
        const points = dojiAverages(candles, 60);
        expect(points[0].time).toBe(T0 + (DOJI_AVERAGE_PERIOD - 1) * HALF_HOUR);
    });
});

describe('doji average crosses', () => {
    // 30-minute chart candles with the averages given directly; the last candle is still forming.
    const setup = (closes: number[], gaps: number[]) => {
        const candles = closes.map((close, i) => candle(T0 + i * HALF_HOUR, close, close));
        const averages = gaps.map((gap, i) => ({ time: T0 + i * HALF_HOUR, open: 100, close: 100 + gap }));
        return findDojiCrosses(candles, averages, HALF_HOUR);
    };

    it('marks a Rise where the close line goes above the open line and a Fall where it goes below', () => {
        const crosses = setup([1, 2, 3, 4, 5, 6], [-1, -1, 1, 1, -1, 1]);
        expect(crosses.map(c => [c.direction, c.time - T0])).toEqual([
            ['rise', 2 * HALF_HOUR],
            ['fall', 4 * HALF_HOUR],
        ]);
    });

    it('waits for the lines to part after touching, and ignores the candle still forming', () => {
        const touch = setup([1, 2, 3, 4, 5], [-1, 0, 0, 1, 1]);
        expect(touch.map(c => [c.direction, c.time - T0])).toEqual([['rise', 3 * HALF_HOUR]]);
        const bounce = setup([1, 2, 3, 4], [-1, 0, -1, -1]);
        expect(bounce).toEqual([]);
        // The newest candle (still forming) crosses but is not a signal yet.
        expect(setup([1, 2, 3], [-1, -1, 1])).toEqual([]);
    });

    it('scores each cross by the close one half hour later; an unchanged price is lost', () => {
        const rise_won = setup([1, 5, 6, 0], [-1, 1, 1, 1]);
        expect(rise_won[0]).toMatchObject({ direction: 'rise', price: 5, outcome: 'won', outcome_time: T0 + 2 * 1800 });
        const rise_lost = setup([1, 5, 5, 0], [-1, 1, 1, 1]);
        expect(rise_lost[0].outcome).toBe('lost');
        const fall_won = setup([1, 5, 4, 0], [1, -1, -1, -1]);
        expect(fall_won[0].outcome).toBe('won');
        const pending = setup([1, 5, 0], [-1, 1, 1]);
        expect(pending[0].outcome).toBe('open');
        expect(tallyDojiCrosses([...rise_won, ...rise_lost, ...fall_won, ...pending])).toEqual({
            rise: { won: 1, lost: 1, open: 1 },
            fall: { won: 1, lost: 0, open: 0 },
        });
    });

    it('scores minute-chart crosses half an hour on, not on the next minute', () => {
        const candles = minuteCandles(600, 3);
        const crosses = findDojiCrosses(candles, dojiAverages(candles, 60, 4), 60);
        expect(crosses.length).toBeGreaterThan(0);
        crosses.forEach(c => {
            if (c.outcome === 'open') return;
            expect(c.outcome_time).toBe(c.time + HALF_HOUR);
            const exit = candles.find(k => k.epoch === c.outcome_time) as TCandle;
            const won = c.direction === 'rise' ? exit.close > c.price : exit.close < c.price;
            expect(c.outcome).toBe(won ? 'won' : 'lost');
        });
    });
});
