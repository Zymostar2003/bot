import { checkDigitPattern, describeDigitPattern, hasDigitPattern } from '../digit-pattern';
import { SCAN_TICKS, scanTicks } from '../scanner';

/** 1000 digits with exactly these counts per digit (index = digit), interleaved so every stretch is mixed. */
const digitsWithCounts = (counts: number[]) => {
    const left = [...counts];
    const out: number[] = [];
    while (out.length < 1000) {
        for (let d = 0; d <= 9; d++) {
            if (left[d] > 0 && out.length < 1000) {
                out.push(d);
                left[d]--;
            }
        }
    }
    return out;
};

describe('digit-percentage pattern', () => {
    it('applies to Even, Odd, Over 3/4 and Under 6/5 only', () => {
        expect(hasDigitPattern({ contract: 'DIGITEVEN', barrier: null })).toBe(true);
        expect(hasDigitPattern({ contract: 'DIGITODD', barrier: null })).toBe(true);
        [3, 4].forEach(b => expect(hasDigitPattern({ contract: 'DIGITOVER', barrier: b })).toBe(true));
        [5, 6].forEach(b => expect(hasDigitPattern({ contract: 'DIGITUNDER', barrier: b })).toBe(true));
        expect(hasDigitPattern({ contract: 'DIGITOVER', barrier: 5 })).toBe(false);
        expect(hasDigitPattern({ contract: 'DIGITUNDER', barrier: 7 })).toBe(false);
        expect(hasDigitPattern({ contract: 'DIGITMATCH', barrier: 3 })).toBe(false);
    });

    it('needs two winning digits at 11.2-11.6% and two at 9.2-9.6%, band edges included', () => {
        //            0    1   2    3   4   5   6   7    8   9
        const even = [112, 90, 116, 90, 92, 90, 96, 90, 140, 94];
        const check = checkDigitPattern({ contract: 'DIGITEVEN', barrier: null }, digitsWithCounts(even));
        expect(check.met).toBe(true);
        expect(check.high).toEqual([0, 2]);
        expect(check.low).toEqual([4, 6]);
        expect(describeDigitPattern('EVEN', check)).toBe(
            'Digit pattern (EVEN): met, 11.2-11.6% 0=11.2%, 2=11.6%; 9.2-9.6% 4=9.2%, 6=9.6% (need 2 in each)'
        );
        // The same digits are odd-side losers for Odd: no pattern there.
        expect(checkDigitPattern({ contract: 'DIGITODD', barrier: null }, digitsWithCounts(even)).met).toBe(false);
    });

    it('rejects digits just outside the bands', () => {
        const near = [117, 90, 114, 90, 91, 90, 95, 90, 139, 94];
        const check = checkDigitPattern({ contract: 'DIGITEVEN', barrier: null }, digitsWithCounts(near));
        expect(check.high).toEqual([2]);
        expect(check.low).toEqual([6]);
        expect(check.met).toBe(false);
    });

    it('looks at the digits above the barrier for Over and below it for Under', () => {
        //             0   1   2   3   4    5    6   7   8   9
        const over = [90, 90, 90, 90, 114, 115, 93, 95, 100, 133];
        expect(checkDigitPattern({ contract: 'DIGITOVER', barrier: 3 }, digitsWithCounts(over)).met).toBe(true);
        // Over 4 loses digit 4, leaving one digit in the high band.
        expect(checkDigitPattern({ contract: 'DIGITOVER', barrier: 4 }, digitsWithCounts(over)).met).toBe(false);

        const under = [113, 94, 112, 95, 100, 90, 90, 100, 100, 106];
        expect(checkDigitPattern({ contract: 'DIGITUNDER', barrier: 5 }, digitsWithCounts(under)).met).toBe(true);
        expect(checkDigitPattern({ contract: 'DIGITUNDER', barrier: 6 }, digitsWithCounts(under)).met).toBe(true);
    });

    it('needs a full 1000 ticks', () => {
        const short = digitsWithCounts([112, 90, 116, 90, 92, 90, 96, 90, 140, 94]).slice(-500);
        expect(checkDigitPattern({ contract: 'DIGITEVEN', barrier: null }, short).met).toBe(false);
    });
});

describe('Scanner with the digit pattern', () => {
    const rng = (seed: number) => () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const ticksWithDigits = (digits: number[]) => digits.map((digit, i) => ({ price: 1000 + i + digit / 100, digit }));
    // A strong, building Even lean (well past the statistical bar) whose even digits do not show the pattern.
    const evenBuilding = (n: number) => {
        const r = rng(11);
        return Array.from({ length: n }, (_, i) => {
            const even = r() < 0.52 + 0.14 * (i / n) ** 3;
            const d = Math.floor(r() * 5) * 2;
            return even ? d : d + 1;
        });
    };

    it('keeps a strong Even lean without the digit pattern from being a Signal', () => {
        const scan = scanTicks(ticksWithDigits(evenBuilding(SCAN_TICKS + 100)), ['DIGITEVEN', 'DIGITODD'])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.best.passes).toBe(false);
        expect(scan.quality).not.toBe('SIGNAL');
        expect(scan.reasons[scan.reasons.length - 1]).toMatch(/^Digit pattern \(EVEN\): not met/);
    });

    it('calls a strong Even lean with the digit pattern a Signal', () => {
        // 545 evens in the last 1000: 0 and 2 in the high band, 4 and 6 in the low band, the rest on 8.
        const counts = [114, 91, 115, 91, 93, 91, 94, 91, 129, 91];
        const evens: number[] = [];
        const odds: number[] = [];
        counts.forEach((c, d) => {
            for (let i = 0; i < c; i++) (d % 2 ? odds : evens).push(d);
        });
        const r = rng(5);
        const shuffle = (list: number[]) => {
            for (let i = list.length - 1; i > 0; i--) {
                const j = Math.floor(r() * (i + 1));
                [list[i], list[j]] = [list[j], list[i]];
            }
            return list;
        };
        shuffle(evens);
        shuffle(odds);
        // 262 evens in the older 500 ticks and 283 in the latest 500, spread evenly inside each half.
        const last: number[] = [];
        let e = 0;
        let o = 0;
        [262, 283].forEach(half_evens => {
            for (let i = 0; i < 500; i++) {
                const due = Math.floor(((i + 1) * half_evens) / 500) - Math.floor((i * half_evens) / 500);
                last.push(due ? evens[e++] : odds[o++]);
            }
        });
        const before = Array.from({ length: 100 }, (_, i) => (i % 9 < 5 ? (i % 5) * 2 : ((i % 5) * 2 + 1) % 10));
        const scan = scanTicks(ticksWithDigits([...before, ...last]), ['DIGITEVEN', 'DIGITODD'])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.reasons[scan.reasons.length - 1]).toMatch(/^Digit pattern \(EVEN\): met/);
        expect(scan.best.passes).toBe(true);
        expect(scan.quality).toBe('SIGNAL');
    });
});
