import { checkDigitPattern, describeDigitPattern, hasDigitPattern } from '../digit-pattern';
import { combineRounds, scanTicks } from '../scanner';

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
    const ticksWithDigits = (digits: number[]) => digits.map((digit, i) => ({ price: 1000 + i + digit / 100, digit }));
    // 100 older ticks, then the last 1000 with these exact digit counts.
    const scanWith = (counts: number[], contracts: Parameters<typeof scanTicks>[1]) =>
        scanTicks(
            ticksWithDigits([...Array.from({ length: 100 }, (_, i) => i % 10), ...digitsWithCounts(counts)]),
            contracts
        );

    it('calls Even a Signal when the last 1000 ticks show the pattern, with no other condition', () => {
        const scan = scanWith([112, 90, 116, 90, 92, 90, 96, 90, 140, 94], ['DIGITEVEN', 'DIGITODD'])!;
        expect(scan.best.label).toBe('EVEN');
        expect(scan.quality).toBe('SIGNAL');
        expect(scan.by_pattern).toBe(true);
        expect(scan.best.confidence).toBe(80);
        expect(scan.reasons[0]).toMatch(/^Digit pattern \(EVEN\): met, 11.2-11.6% 0=11.2%, 2=11.6%/);
    });

    it('shows nothing for Even/Odd without the pattern, however strong the lean', () => {
        const scan = scanWith([130, 80, 130, 80, 130, 80, 130, 80, 130, 30], ['DIGITEVEN', 'DIGITODD'])!;
        expect(scan.quality).toBe('REJECT');
        expect(scan.reasons[0]).toMatch(/not met/);
    });

    it('offers Over 3/4 and Under 5/6 only, and calls the one with the pattern', () => {
        //    0   1   2   3   4    5    6   7   8    9
        const over = [90, 90, 90, 90, 114, 115, 93, 95, 100, 133];
        const scan = scanWith(over, ['DIGITOVER', 'DIGITUNDER'])!;
        expect(scan.best.label).toBe('OVER 3');
        expect(scan.quality).toBe('SIGNAL');
        const none = scanWith([100, 100, 100, 100, 100, 100, 100, 100, 100, 100], ['DIGITOVER', 'DIGITUNDER'])!;
        expect(['OVER 3', 'OVER 4', 'UNDER 5', 'UNDER 6']).toContain(none.best.label);
        expect(none.quality).toBe('REJECT');
    });

    it('keeps a pattern Signal seen in the last round only', () => {
        const hit = scanWith([112, 90, 116, 90, 92, 90, 96, 90, 140, 94], ['DIGITEVEN', 'DIGITODD'])!;
        const miss = scanWith([100, 100, 100, 100, 100, 100, 100, 100, 100, 100], ['DIGITEVEN', 'DIGITODD'])!;
        expect(combineRounds([miss, miss, hit])!.quality).toBe('SIGNAL');
        expect(combineRounds([hit, hit, miss])!.quality).toBe('REJECT');
    });
});
