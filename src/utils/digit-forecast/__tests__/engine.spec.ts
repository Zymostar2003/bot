import { buildTickCandles, classifyCandle } from '../candles';
import { buildForecast, pickOverUnder, pickWins } from '../engine';

// Deterministic pseudo-random numbers so the tests are repeatable.
const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

const makeSeries = (n: number, pickDigit: (r: () => number, i: number) => number, seed = 7) => {
    const r = rng(seed);
    const digits: number[] = [];
    const quotes: number[] = [];
    const epochs: number[] = [];
    let price = 1000;
    for (let i = 0; i < n; i++) {
        const d = pickDigit(r, i);
        price = Math.floor(price + (r() - 0.5) * 20) + d / 100;
        digits.push(d);
        quotes.push(price);
        epochs.push(1_700_000_000 + i);
    }
    return { digits, quotes, epochs };
};

describe('digit forecast engine', () => {
    it('finds no real edge in fair random digits', () => {
        const { digits, quotes, epochs } = makeSeries(2000, r => Math.floor(r() * 10));
        const f = buildForecast(digits, quotes, epochs, 10)!;
        expect(f.probabilities.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
        f.probabilities.forEach(p => expect(Math.abs(p - 0.1)).toBeLessThan(0.03));
        f.picks.forEach(p => {
            expect(p.significant).toBe(false);
            expect(p.strength).toBe('none');
        });
    });

    it('picks up a planted bias toward digit 7', () => {
        const { digits, quotes, epochs } = makeSeries(2000, r => (r() < 0.25 ? 7 : Math.floor(r() * 10)));
        const f = buildForecast(digits, quotes, epochs, 10)!;
        const match = f.picks.find(p => p.market === 'matches')!;
        expect(match.label).toBe('MATCH 7');
        expect(match.edge).toBeGreaterThan(0.5);
        expect(match.significant).toBe(true);
        const eo = f.picks.find(p => p.market === 'even_odd')!;
        expect(eo.contract).toBe('ODD');
    });

    it('picks up an alternating even/odd pattern through the chains', () => {
        const { digits, quotes, epochs } = makeSeries(2000, (r, i) => (Math.floor(r() * 5) * 2 + (i % 2)) % 10);
        const f = buildForecast(digits, quotes, epochs, 10)!;
        const eo = f.picks.find(p => p.market === 'even_odd')!;
        expect(eo.contract).toBe(digits[digits.length - 1] % 2 === 0 ? 'ODD' : 'EVEN');
        expect(eo.probability).toBeGreaterThan(0.8);
    });

    it('scores methods over a whole run and still finds a lasting bias', () => {
        const { digits, quotes, epochs } = makeSeries(2000, r => (r() < 0.25 ? 3 : Math.floor(r() * 10)));
        const f = buildForecast(digits, quotes, epochs, 10, new Map(), 15)!;
        expect(f.picks.find(p => p.market === 'matches')!.label).toBe('MATCH 3');
    });

    it('almost never calls a signal on fair random digits', () => {
        let signals = 0;
        for (let seed = 1; seed <= 30; seed++) {
            const { digits, quotes, epochs } = makeSeries(1200, r => Math.floor(r() * 10), seed * 101);
            const f = buildForecast(digits, quotes, epochs, 10, new Map(), 10)!;
            signals += f.picks.filter(p => p.significant).length;
        }
        // 30 markets x 4 picks: at a 5% family-wise error rate, a handful at most.
        expect(signals).toBeLessThanOrEqual(6);
    });

    it('waits for enough ticks', () => {
        const { digits, quotes, epochs } = makeSeries(50, r => Math.floor(r() * 10));
        expect(buildForecast(digits, quotes, epochs, 10)).toBeNull();
    });

    it('scores picks correctly', () => {
        expect(pickWins({ contract: 'OVER', barrier: 3 }, 4)).toBe(true);
        expect(pickWins({ contract: 'UNDER', barrier: 3 }, 3)).toBe(false);
        expect(pickWins({ contract: 'DIFFER', barrier: 3 }, 3)).toBe(false);
        expect(pickWins({ contract: 'EVEN', barrier: null }, 0)).toBe(true);
        const p = [0.2, 0.2, 0.2, 0.2, 0.2, 0, 0, 0, 0, 0];
        expect(pickOverUnder(p)).toMatchObject({ contract: 'UNDER', barrier: 5 });
    });

    it('classifies candle types', () => {
        expect(classifyCandle({ open: 10, close: 10.01, high: 11, low: 9, start: 0, end: 1 })).toBe('doji');
        expect(classifyCandle({ open: 10, close: 12, high: 12, low: 10, start: 0, end: 1 })).toBe('bull_marubozu');
        expect(classifyCandle({ open: 10, close: 10.4, high: 10.5, low: 9, start: 0, end: 1 })).toBe('hammer');
        expect(buildTickCandles([1, 2, 3, 4, 5, 6, 7], 3)).toHaveLength(2);
    });

    it('is fast enough to run on every tick', () => {
        const { digits, quotes, epochs } = makeSeries(3000, r => Math.floor(r() * 10));
        const cache = new Map();
        let t0 = Date.now();
        buildForecast(digits, quotes, epochs, 10, cache);
        const first = Date.now() - t0;
        t0 = Date.now();
        buildForecast(digits, quotes, epochs, 10, cache);
        const next = Date.now() - t0;
        // eslint-disable-next-line no-console
        console.log(`first ${first}ms, cached ${next}ms`);
        expect(next).toBeLessThan(200);
    });
});
