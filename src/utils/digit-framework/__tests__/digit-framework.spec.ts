import {
    analyzeDigits,
    balanceClass,
    ci95,
    DigitAnalyzer,
    gapsOf,
    MAX_ENTROPY,
    streakOf,
    windowStats,
    zScore,
} from '../analysis';
import { composite, PICKS, regimeOf, SIGNAL_Z } from '../composite';
import { combineRounds, SCAN_TICKS, scanAsset, TAssetScan } from '../scanner';

// A seeded uniform RNG (mulberry32) so every run sees the same "random" digits.
const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const uniform = (n: number, seed = 1) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => Math.floor(r() * 10));
};
// Digits where `bias(d)` raises some digits' weight.
const biased = (n: number, weight: (d: number) => number, seed = 3) => {
    const r = rng(seed);
    const weights = Array.from({ length: 10 }, (_, d) => weight(d));
    const total = weights.reduce((s, w) => s + w, 0);
    return Array.from({ length: n }, () => {
        let x = r() * total;
        for (let d = 0; d < 10; d++) if ((x -= weights[d]) < 0) return d;
        return 9;
    });
};
const ticksOf = (digits: number[]) => digits.map(digit => ({ price: 0, digit }));
const DIGIT_CTS = ['DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'] as const;

describe('Digit framework: balance', () => {
    it('computes percentages, imbalance, z-scores and the threshold sweep exactly', () => {
        // 0-9 once each, then 6 and 8 twice more: 14 digits, 9 even.
        const s = windowStats([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 6, 8, 6, 8], 20);
        expect(s.n).toBe(14);
        expect(s.counts).toEqual([1, 1, 1, 1, 1, 1, 3, 1, 3, 1]);
        expect(s.even_pct).toBeCloseTo((9 / 14) * 100);
        expect(s.even_imbalance).toBeCloseTo(((9 - 5) / 14) * 100);
        expect(s.even_z).toBeCloseTo((9 - 7) / Math.sqrt(14 * 0.25));
        expect(s.over_pct).toBeCloseTo((9 / 14) * 100); // 5,6,7,8,9,6,8,6,8
        expect(s.over_sweep[0]).toBeCloseTo((13 / 14) * 100); // Over 0: everything but the 0
        expect(s.over_sweep[8]).toBeCloseTo((1 / 14) * 100); // Over 8: the 9
        expect(s.mid_pct).toBeCloseTo((6 / 14) * 100); // 3, 4, 5, 6, 6, 6
        expect(s.match_z[6]).toBeCloseTo(zScore(3, 14, 0.1));
        expect([s.hot, s.cold]).toEqual([6, 0]);
    });

    it('classifies balance by |z| and reports a 95% interval', () => {
        expect([0.5, -1.5, 2.5, -3.2].map(balanceClass)).toEqual(['balanced', 'leaning', 'strong', 'extreme']);
        expect(ci95(50, 1000)).toBeCloseTo(3.1, 1);
        expect(ci95(10, 1000)).toBeCloseTo(1.86, 1);
    });

    it('tracks streaks, gaps and entropy', () => {
        expect(streakOf([1, 3, 2, 4, 6], d => (d % 2 ? 'odd' : 'even'))).toEqual({ side: 'even', length: 3, max: 3 });
        expect(gapsOf([5, 1, 5, 2])).toEqual([4, 2, 0, 4, 4, 1, 4, 4, 4, 4]);
        expect(windowStats([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 20).entropy).toBeCloseTo(MAX_ENTROPY);
        expect(windowStats([7, 7, 7, 7], 20).entropy).toBe(0);
    });
});

describe('Digit framework: a fair RNG', () => {
    const digits = uniform(5010);
    const f = analyzeDigits(digits)!;

    it('stays at the baselines with z near 0 in every window that has enough ticks', () => {
        expect(f.long.window).toBe(5000);
        f.windows
            .filter(w => w.n >= 500)
            .forEach(w => {
                expect(Math.abs(w.even_pct - 50)).toBeLessThan(w.even_ci + 1);
                expect(Math.abs(w.over_pct - 50)).toBeLessThan(w.over_ci + 1);
                expect(Math.abs(w.even_z)).toBeLessThan(3);
                expect(Math.abs(w.over_z)).toBeLessThan(3);
                w.pct.forEach(p => expect(Math.abs(p - 10)).toBeLessThan(ci95(10, w.n) + 1));
                w.match_z.forEach(z => expect(Math.abs(z)).toBeLessThan(3.5));
            });
        expect(f.long.entropy / MAX_ENTROPY).toBeGreaterThan(0.995);
    });

    it('rarely calls a Signal on pure noise', () => {
        const tally = { SIGNAL: 0, WATCH: 0, REJECT: 0 };
        for (let seed = 1; seed <= 200; seed++) {
            tally[scanAsset(ticksOf(uniform(SCAN_TICKS, seed * 7919)), [...DIGIT_CTS])!.quality]++;
        }
        // One round alone; the Scanner also needs the pick to hold in 2 of its 3 rounds.
        expect(tally.SIGNAL / 200).toBeLessThan(0.06);
        expect(tally.WATCH / 200).toBeLessThan(0.25);
    });
});

describe('Digit framework: shift, momentum and events', () => {
    it('measures the short window against the long one and its momentum', () => {
        // 1000 fair digits, then 100 all even: Even jumps in the last 100.
        const digits = [...uniform(1000, 5), ...biased(100, d => (d % 2 ? 0 : 1))];
        const f = analyzeDigits(digits)!;
        const shift100 = f.shifts.find(s => s.window === 100)!;
        expect(f.short.even_pct).toBe(100);
        expect(shift100.even).toBeCloseTo(100 - f.long.even_pct);
        expect(f.momentum.even).toBeGreaterThan(0);
    });

    it('logs a 50% crossover when the short window flips side', () => {
        const analyzer = new DigitAnalyzer();
        [...Array(100).fill(1), ...Array(51).fill(2)].forEach(d => analyzer.analyze(d));
        expect(analyzer.log.some(e => e.kind === 'even_50')).toBe(true);
        expect(() => analyzer.analyze(10)).toThrow('Not a digit');
    });

    it('gives the same features streaming as in one batch', () => {
        const digits = uniform(1200, 9);
        const analyzer = new DigitAnalyzer();
        let last = null;
        for (const d of digits) last = analyzer.analyze(d);
        expect(last).toEqual(analyzeDigits(digits));
    });
});

describe('Digit framework: composite and confluence', () => {
    it('ranks Even first on an Even-heavy market and calls it a Signal once it holds', () => {
        const digits = biased(SCAN_TICKS, d => (d % 2 ? 1 : 1.5), 4);
        const scan = scanAsset(ticksOf(digits), [...DIGIT_CTS])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.quality).toBe('SIGNAL');
        expect(scan.validated).toBe(true);
        expect(scan.reasons[0]).toMatch(/^Distribution: EVEN \d+\.\d% ±\d\.\d in 1000 ticks \(fair 50%\)/);
        expect(scan.reasons.map(r => r.split(':')[0])).toEqual([
            'Distribution',
            'Balance',
            'Shift',
            'Hot/cold',
            'Confluence',
            'Validation',
        ]);
    });

    it('notes Even + Over together and boosts both', () => {
        // 6 and 8 heavy: even and over at once.
        const f = analyzeDigits(biased(1100, d => (d === 6 || d === 8 ? 2.2 : 1)))!;
        const c = composite(f);
        expect(c.confluence.some(n => n.startsWith('EVEN + OVER both strong → digits 6, 8'))).toBe(true);
        expect(c.ranked.find(p => p.label === 'EVEN')!.notes.length).toBeGreaterThan(0);
    });

    it('lets a hot digit back its own parity and weaken the other', () => {
        const f = analyzeDigits(biased(1100, d => (d === 7 ? 2.2 : 1)))!;
        const c = composite(f);
        expect(c.confluence.some(n => /^Hot digit 7 .* backs ODD$/.test(n))).toBe(true);
        const odd = c.ranked.find(p => p.label === 'ODD')!;
        const even = c.ranked.find(p => p.label === 'EVEN')!;
        expect(odd.notes.some(n => n.startsWith('Hot digit 7'))).toBe(true);
        expect(odd.score).toBeGreaterThan(odd.base);
        expect(even.notes).toContain('Conflicts with hot digit 7');
        expect(even.score).toBeLessThan(even.base);
    });

    it('reads a fair stream as random and a tightening one as concentrated', () => {
        const fair = analyzeDigits(uniform(1100, 2))!;
        expect(['random', 'normal']).toContain(regimeOf(fair));
        const tight = analyzeDigits([...uniform(1000, 4), ...biased(100, d => (d === 3 ? 6 : 1))])!;
        expect(regimeOf(tight)).toBe('concentrated');
        expect(composite(tight).ranked.find(p => p.label === 'MATCHES 3')!.notes[0]).toContain('Matches 3 favoured');
    });

    it('holds a strong lean at Watch while the last 100 ticks go against it', () => {
        // Same bias, another sample: Even leads over 1000 ticks but the last 100 lean Odd.
        const scan = scanAsset(ticksOf(biased(SCAN_TICKS, d => (d % 2 ? 1 : 1.5), 3)), [...DIGIT_CTS])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.quality).toBe('WATCH');
        expect(scan.reasons.find(r => r.startsWith('Shift'))).toMatch(/^Shift: last 100 -\d/);
    });

    it('only scores the contracts the asset may trade', () => {
        const scan = scanAsset(ticksOf(biased(SCAN_TICKS, d => (d % 2 ? 1 : 1.5))), ['DIGITMATCH', 'DIGITDIFF'])!;
        expect(scan.best.contract).toMatch(/DIGITMATCH|DIGITDIFF/);
        expect(PICKS).toHaveLength(2 + 5 + 5 + 20);
        expect(SIGNAL_Z.matchesdiffers).toBeGreaterThan(SIGNAL_Z.evenodd);
    });

    it('needs a full 1000-tick sample', () => {
        expect(scanAsset(ticksOf(uniform(900)), [...DIGIT_CTS])).toBeNull();
    });
});

describe('Digit framework: rounds', () => {
    const round = (label: string, passes: boolean, quality: TAssetScan['quality'], confidence = 80): TAssetScan => ({
        best: { contract: 'DIGITEVEN', barrier: null, label, confidence, passes },
        validated: passes,
        quality,
        reasons: ['x'],
        facts: {
            family: 'evenodd',
            label,
            long_pct: 55,
            short_pct: 56,
            short_window: 100,
            fair_pct: 50,
            ticks: 1000,
            z: 3,
            z_bar: 2,
            shift: 1,
            passes,
            validated: passes,
        },
    });

    it('keeps a Signal that held in 2 of 3 rounds, and makes a one-round Signal a Watch', () => {
        expect(combineRounds([round('EVEN', true, 'SIGNAL'), null, round('EVEN', true, 'SIGNAL', 90)])).toMatchObject({
            quality: 'SIGNAL',
            held: 2,
            best: { confidence: 85 },
        });
        const once = combineRounds([
            round('ODD', false, 'WATCH'),
            round('EVEN', false, 'WATCH'),
            round('EVEN', true, 'SIGNAL'),
        ]);
        expect(once).toMatchObject({ quality: 'WATCH', held: 1 });
        expect(once!.reasons.at(-1)).toBe('Consistency: EVEN passed in 1/3 rounds');
    });
});
