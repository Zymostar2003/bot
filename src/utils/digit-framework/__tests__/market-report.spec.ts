import { analyseMarket, stillHolds } from '../market-report';
import { scanAsset } from '../scanner';

// A seeded uniform RNG (mulberry32) so every run sees the same "random" digits.
const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const evenLeaning = (n: number, even = 0.6, seed = 7) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => {
        const d = Math.floor(r() * 5) * 2;
        return r() < even ? d : d + 1;
    });
};
const DIGIT_CTS = ['DIGITEVEN', 'DIGITODD', 'DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF'] as const;

describe('analyseMarket (the Agent analyst on the digit framework)', () => {
    it('reads digit picks with the framework and agrees with the Scanner on the best pick', () => {
        const digits = evenLeaning(1200);
        const report = analyseMarket({ digits, families: ['evenodd', 'overunder', 'matchesdiffers'] });
        expect(report.features?.long.n).toBe(1000);
        expect(report.best?.label).toBe('EVEN');
        expect(report.best?.passes).toBe(true);
        expect(report.best?.frame).toBeDefined();
        const scan = scanAsset(
            digits.map(digit => ({ price: 0, digit })),
            [...DIGIT_CTS]
        );
        expect(scan?.best.label).toBe(report.best?.label);
        expect(scan?.best.confidence).toBe(report.best?.confidence);
    });

    it('gives no signal on fair digits', () => {
        const r = rng(21);
        const digits = Array.from({ length: 1200 }, () => Math.floor(r() * 10));
        const report = analyseMarket({ digits });
        expect(report.ranked.some(p => p.passes)).toBe(false);
    });

    it('keeps Rise/Fall on the sequential engine', () => {
        const r = rng(4);
        let price = 100;
        const prices = Array.from({ length: 1001 }, () => (price += r() < 0.5 ? 0.1 : -0.1));
        const report = analyseMarket({ digits: [], prices, families: ['risefall'] });
        expect(report.features).toBeNull();
        expect(report.ranked.map(p => p.label).sort()).toEqual(['FALL', 'RISE']);
        expect(report.ranked.every(p => p.seq && !p.frame)).toBe(true);
    });

    it('drops a digit pick that falls under the Watch bar', () => {
        const strong = analyseMarket({ digits: evenLeaning(1200), families: ['evenodd'] }).best!;
        expect(stillHolds(strong)).toBe(true);
        const faded = analyseMarket({ digits: evenLeaning(1200, 0.5, 9), families: ['evenodd'] }).ranked.find(
            p => p.label === strong.label
        )!;
        expect(stillHolds(faded)).toBe(false);
    });
});
