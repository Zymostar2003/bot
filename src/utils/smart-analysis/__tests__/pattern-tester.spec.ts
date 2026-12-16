import { DEFAULT_TESTER_SETTINGS, lastDigit, runPatternTest, zNeeded, zScore } from '../pattern-tester';

// Small seeded generator, so the tests don't depend on luck.
const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

// A random walk with 2 decimals, like Volatility 100.
const randomWalk = (n: number, random: () => number) => {
    let quote = 1000;
    return Array.from({ length: n }, (_, i) => {
        quote = Math.round((quote + (random() - 0.5) * 2) * 100) / 100;
        return { epoch: i, quote };
    });
};

describe('pattern tester', () => {
    it('reads the last digit at the market precision', () => {
        expect(lastDigit(1234.5, 2)).toBe(0);
        expect(lastDigit(1234.57, 2)).toBe(7);
        expect(lastDigit(98.123, 3)).toBe(3);
    });

    it('scores wins against chance', () => {
        expect(zScore(50, 100, 0.5)).toBe(0);
        expect(zScore(60, 100, 0.5)).toBeCloseTo(2, 5);
        expect(zNeeded(1)).toBeCloseTo(1.645, 2);
        expect(zNeeded(10)).toBeGreaterThan(zNeeded(1));
    });

    it('finds no edge when the digits are random', () => {
        const ticks = randomWalk(20000, seeded(7));
        const result = runPatternTest(ticks, 2);

        expect(result.ticks).toBe(20000);
        expect(result.learn_ticks).toBe(10000);
        expect(result.check_ticks).toBe(5000);
        expect(result.recheck_ticks).toBe(5000);
        expect(result.patterns.length).toBeGreaterThan(10);
        expect(result.edges).toEqual([]);
        expect(result.faded.every(p => p.status === 'faded')).toBe(true);
        result.digit_share.forEach(share => expect(share).toBeGreaterThan(0.08));
    });

    it('finds a planted pattern: after a fast rise the next digit is even', () => {
        const random = seeded(11);
        const ticks = randomWalk(20000, random);
        const { short_ticks } = DEFAULT_TESTER_SETTINGS;
        // Whenever the price rose by more than 1.2 over the short scale, make the next digit even.
        for (let i = short_ticks; i < ticks.length - 1; i++) {
            if (ticks[i].quote - ticks[i - short_ticks].quote > 1.2) {
                const next = ticks[i + 1];
                const cents = Math.round(next.quote * 100);
                if (cents % 2) next.quote = (cents + 1) / 100;
            }
        }

        const result = runPatternTest(ticks, 2);

        expect(result.edges.length).toBeGreaterThan(0);
        result.edges.forEach(edge => {
            expect(edge.parts.short).toBe('up');
            expect(edge.parts.speed).toBe('fast');
            expect(edge.bet.id).toBe('even');
            expect(edge.check.rate).toBeGreaterThan(0.6);
            expect(edge.recheck.rate).toBeGreaterThan(0.6);
            expect(edge.status).toBe('edge');
        });
    });
});
