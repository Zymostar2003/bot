import { combineRounds, scanAsset } from '@/utils/digit-framework/scanner';
import { buildAiAnalysis, missingForSignal } from '../ai-analysis';
import { TScanFacts, TScanResult } from '../types';

const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const evenLeaning = (n: number, seed: number) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => {
        const d = Math.floor(r() * 5) * 2;
        return { price: 0, digit: r() < 0.6 ? d : d + 1 };
    });
};

const resultOf = (scan: NonNullable<ReturnType<typeof combineRounds>>): TScanResult => ({
    asset: 'R_50',
    assetLabel: 'Volatility 50',
    ct: scan.best.contract as TScanResult['ct'],
    ctLabel: 'Even',
    dir: scan.best.label,
    score: scan.best.confidence,
    reasons: scan.reasons,
    ticks: 1016,
    barrier: scan.best.barrier,
    quality: scan.quality,
    facts: scan.facts,
});

const facts = (over: Partial<TScanFacts>): TScanFacts => ({
    family: 'evenodd',
    label: 'EVEN',
    long_pct: 53,
    short_pct: 52,
    short_window: 100,
    fair_pct: 50,
    ticks: 1000,
    z: 1.9,
    z_bar: 2,
    shift: -1,
    score: 0.4,
    score_bar: 0.5,
    regime: 'normal',
    passes: false,
    validated: false,
    held: 0,
    rounds: 3,
    ...over,
});

describe('Scanner advice (the digit framework)', () => {
    it('backs a Signal with the numbers the framework found', () => {
        const rounds = [3, 1, 2].map(seed => scanAsset(evenLeaning(1016, seed), ['DIGITEVEN', 'DIGITODD']));
        const scan = combineRounds(rounds)!;
        expect(scan.quality).toBe('SIGNAL');
        expect(scan.facts).toMatchObject({ label: 'EVEN', held: 2, rounds: 3, passes: true, validated: true });
        const advice = buildAiAnalysis(resultOf(scan));
        expect(advice.decision).toMatch(/^Signal: EVEN on Volatility 50, \d+\.\d% over 1000 ticks \(fair 50%\), z \+/);
        expect(advice.decision).toContain('passed in 2/3 rounds');
        expect(advice.entryTrigger).toContain('3 against, 2 on EVEN, 2 against, then fire');
        expect(advice.reversalWarning).toMatch(/^Momentum [+-]\d/);
        expect(advice.decision).not.toMatch(/Poisson|live monitor|STRONG/);
    });

    it('calls a Watch when the last round turns against the pick, and says why', () => {
        // Round 3's last 100 ticks lean Odd against the long Even edge: the Signal rule wants that shift ≥ 0.
        const rounds = [1, 2, 3].map(seed => scanAsset(evenLeaning(1016, seed), ['DIGITEVEN', 'DIGITODD']));
        const scan = combineRounds(rounds)!;
        expect(scan.quality).toBe('WATCH');
        const advice = buildAiAnalysis(resultOf(scan));
        expect(advice.decision).toMatch(/^Watch only: EVEN on Volatility 50/);
        expect(advice.decision).toContain('Missing: the last 100 ticks run against it (-6.2 pp)');
    });

    it('says what keeps a Watch from being a Signal', () => {
        expect(missingForSignal(facts({}))).toEqual([
            'score +0.40 (needs +0.50)',
            'z +1.9 (needs +2.0)',
            'the last 100 ticks run against it (-1.0 pp)',
            'passed in 0/3 rounds (needs 2)',
        ]);
        expect(missingForSignal(facts({ score: 0.6, z: 2.5, shift: 1, passes: true, held: 1 }))).toEqual([
            'not yet held 5 ticks back',
            'passed in 1/3 rounds (needs 2)',
        ]);
        expect(missingForSignal(facts({ regime: 'random', score: 0.6, z: 2.5, shift: 0, held: 2 }))).toEqual([
            'the market reads random',
        ]);
    });

    it('reads Matches and Differs by the target digit and its gap', () => {
        const base: TScanResult = {
            asset: 'R_10',
            assetLabel: 'Volatility 10',
            ct: 'DIGITDIFF',
            ctLabel: 'Differs',
            dir: 'DIFFERS 7',
            score: 70,
            reasons: [],
            ticks: 1016,
            barrier: 7,
            quality: 'WATCH',
            facts: facts({
                family: 'matchesdiffers',
                label: 'DIFFERS 7',
                long_pct: 94,
                short_pct: 95,
                fair_pct: 90,
                z: 2.5,
                z_bar: 2.8,
                gap: 31,
            }),
        };
        const differs = buildAiAnalysis(base);
        expect(differs.watch).toContain('Digit 7 is cold: it came up in 6.0% of the last 1000 ticks');
        expect(differs.watch).toContain('last seen 31 ticks ago');
        expect(differs.entryTrigger).toContain('Differs needs no pullback');
        const matches = buildAiAnalysis({
            ...base,
            ct: 'DIGITMATCH',
            dir: 'MATCHES 7',
            facts: { ...base.facts!, label: 'MATCHES 7', long_pct: 14, short_pct: 15, fair_pct: 10, gap: 2 },
        });
        expect(matches.watch).toContain('Digit 7 is hot: 14.0% over 1000');
        expect(matches.reversalWarning).toContain('hot digit is fading');
    });

    it('names the winning digits of an Over/Under pick', () => {
        const advice = buildAiAnalysis({
            asset: 'R_25',
            assetLabel: 'Volatility 25',
            ct: 'DIGITOVER',
            ctLabel: 'Over',
            dir: 'OVER 3',
            score: 72,
            reasons: [],
            ticks: 1016,
            barrier: 3,
            quality: 'WATCH',
            facts: facts({ family: 'overunder', label: 'OVER 3', fair_pct: 60, long_pct: 63, z_bar: 2.3 }),
        });
        expect(advice.watch).toContain('OVER 3 wins on digits 4–9');
        expect(advice.decision).toMatch(/^Watch only: OVER 3 on Volatility 25/);
    });
});

describe('Rise/Fall advice names N-tick contracts', () => {
    // Steps +0.1, +0.1, −0.1: every 3 ticks in a row end higher, so every 3-tick Rise contract wins.
    const prices = Array.from({ length: 3200 }, (_, i) => 100 + Math.floor(i / 3) * 0.1 + [0, 0.1, 0.2][i % 3]);
    const ticks = prices.map(price => ({ price, digit: Number(price.toFixed(2).slice(-1)) }));

    it('counts the contracts the ticks held and says how long each is', () => {
        const scan = scanAsset(ticks, ['CALL'], { rise_fall_ticks: 3 });
        expect(scan?.facts).toMatchObject({ family: 'risefall', contract_ticks: 3, ticks: 1000, short_window: 100 });
        const long = scanAsset(ticks.slice(-1501), ['CALL'], { rise_fall_ticks: 5 });
        expect(long?.facts).toMatchObject({ contract_ticks: 5, ticks: 300 });
        const advice = buildAiAnalysis({ ...resultOf(combineRounds([scan])!), ctLabel: 'Rise', dir: 'RISE' });
        expect(advice.watch).toContain('of the last 1000 3-tick contracts (exit tick against entry tick)');
    });
});
