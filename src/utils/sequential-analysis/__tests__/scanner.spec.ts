import { combineRounds, SCAN_TICKS, scanTicks, stageFindings } from '../scanner';

// These tests cover the stages, validation and rounds; the digit-percentage rule has its own spec
// (digit-pattern.spec.ts), so here it always holds.
jest.mock('../digit-pattern', () => ({
    ...jest.requireActual('../digit-pattern'),
    checkDigitPattern: () => ({ met: true, high: [0, 2], low: [4, 6], pcts: Array(10).fill(10) }),
}));

const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// Prices whose last digit leans Even more and more toward the end.
const ticksWithDigits = (digits: number[]) => digits.map((digit, i) => ({ price: 1000 + i + digit / 100, digit }));
const evenBuilding = (n: number) => {
    const r = rng(11);
    return Array.from({ length: n }, (_, i) => {
        const even = r() < 0.52 + 0.14 * (i / n) ** 3;
        const d = Math.floor(r() * 5) * 2;
        return even ? d : d + 1;
    });
};

describe('Scanner on the sequential engine', () => {
    it('calls a validated, building Even edge a SIGNAL with a finding per stage', () => {
        const scan = scanTicks(ticksWithDigits(evenBuilding(SCAN_TICKS + 100)), ['DIGITEVEN', 'DIGITODD'])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.validated).toBe(true);
        expect(scan.quality).toBe('SIGNAL');
        expect(scan.reasons).toHaveLength(6);
        expect(scan.reasons[0]).toMatch(/^Distribution: EVEN 1000→/);
        expect(scan.reasons[5]).toMatch(/^Digit pattern \(EVEN\): met/);
    });

    it('only ranks the contracts the asset may trade', () => {
        const scan = scanTicks(ticksWithDigits(evenBuilding(SCAN_TICKS)), ['CALL', 'PUT'])!;
        expect(['RISE', 'FALL']).toContain(scan.best.label);
    });

    it('needs the full window', () => {
        expect(scanTicks(ticksWithDigits(evenBuilding(500)), ['DIGITEVEN'])).toBeNull();
    });

    it('says when the criteria are not met', () => {
        const scan = scanTicks(ticksWithDigits(evenBuilding(SCAN_TICKS)), ['DIGITODD'])!;
        expect(scan.quality).toBe('REJECT');
        expect(stageFindings(scan.best, false)[4]).toBe('Validation: criteria not met');
    });
});

describe('combining scan rounds', () => {
    const base = scanTicks(ticksWithDigits(evenBuilding(SCAN_TICKS + 100)), ['DIGITEVEN', 'DIGITODD'])!;
    const failing = { ...base, quality: 'REJECT' as const, best: { ...base.best, passes: false, confidence: 40 } };

    it('keeps a Signal that held in enough rounds, averaging its confidence', () => {
        const combined = combineRounds([failing, base, base])!;
        expect(combined.quality).toBe('SIGNAL');
        expect(combined.held).toBe(2);
        expect(combined.best.confidence).toBe(Math.round((40 + 2 * base.best.confidence) / 3));
        expect(combined.reasons[combined.reasons.length - 1]).toBe('Consistency: EVEN passed in 2/3 rounds');
    });

    it('downgrades a Signal seen in one round only to Watch', () => {
        expect(combineRounds([failing, failing, base])!.quality).toBe('WATCH');
    });

    it('is empty when no round found anything', () => {
        expect(combineRounds([null, null])).toBeNull();
    });
});
