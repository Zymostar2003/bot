import {
    exitTickAfter,
    isRiseFallContract,
    nTickMoves,
    riseFallOutcome,
    tickDuration,
    tickDurationFromXml,
} from '../settlement';

// The ticks of one 3-tick contract: T0 is the entry spot, T3 the exit spot.
const T = [100.0, 99.8, 100.1];

describe('riseFallOutcome: exit TN against the entry T0', () => {
    it('N=3 FALL: wins below the entry, loses above it or level with it', () => {
        // T1 and T2 cross the entry both ways; only T3 against T0 counts.
        expect(riseFallOutcome('PUT', T[0], exitTickAfter([...T, 99.5], 0, 3))).toBe('won');
        expect(riseFallOutcome('PUT', T[0], exitTickAfter([...T, 100.2], 0, 3))).toBe('lost');
        expect(riseFallOutcome('PUT', T[0], exitTickAfter([...T, 100.0], 0, 3))).toBe('lost');
    });

    it('N=3 RISE: wins above the entry, loses below it or level with it', () => {
        expect(riseFallOutcome('CALL', T[0], exitTickAfter([...T, 100.2], 0, 3))).toBe('won');
        expect(riseFallOutcome('CALL', T[0], exitTickAfter([...T, 99.5], 0, 3))).toBe('lost');
        expect(riseFallOutcome('CALL', T[0], exitTickAfter([...T, 100.0], 0, 3))).toBe('lost');
    });

    it('does not compare the last tick with the one before it', () => {
        // T3 = 99.9 is above T2 (a one-tick rise) but below the entry: Fall wins, Rise loses.
        const ticks = [...T, 99.9];
        expect(riseFallOutcome('PUT', ticks[0], exitTickAfter(ticks, 0, 3))).toBe('won');
        expect(riseFallOutcome('CALL', ticks[0], exitTickAfter(ticks, 0, 3))).toBe('lost');
    });

    it('lets a tie win only with "Allow equals" (CALLE/PUTE)', () => {
        expect(riseFallOutcome('CALL', 100, 100)).toBe('lost');
        expect(riseFallOutcome('PUT', 100, 100)).toBe('lost');
        expect(riseFallOutcome('CALLE', 100, 100)).toBe('won');
        expect(riseFallOutcome('PUTE', 100, 100)).toBe('won');
        expect(riseFallOutcome('CALLE', 100, 99.99)).toBe('lost');
        expect(riseFallOutcome('PUTE', 100, 100.01)).toBe('lost');
    });

    it('compares at the market’s pip size when given one', () => {
        expect(riseFallOutcome('PUT', 100.0, 99.9999, 2)).toBe('lost'); // both 100.00: a tie
        expect(riseFallOutcome('PUT', 100.0, 99.9999)).toBe('won');
        expect(riseFallOutcome('CALL', '100.25', '100.26', 2)).toBe('won');
    });

    it('leaves digit contracts and missing prices alone', () => {
        expect(riseFallOutcome('DIGITEVEN', 100, 101)).toBeNull();
        expect(riseFallOutcome('DIGITOVER', 100, 101)).toBeNull();
        expect(riseFallOutcome('CALL', 100, undefined)).toBeNull();
        expect(riseFallOutcome('PUT', null, 99)).toBeNull();
        expect(isRiseFallContract('DIGITMATCH')).toBe(false);
        expect(isRiseFallContract('PUTE')).toBe(true);
    });

    it('has no exit before the N-th tick after the entry', () => {
        expect(exitTickAfter(T, 0, 3)).toBeUndefined();
        expect(exitTickAfter([...T, 99.5], 0, 3)).toBe(99.5);
        expect(exitTickAfter([...T, 99.5], 1, 2)).toBe(99.5);
    });
});

describe('nTickMoves', () => {
    it('gives one-tick moves for N=1', () => {
        expect(nTickMoves([1, 2, 2, 1], 1)).toEqual([1, 0, -1]);
    });

    it('gives separate N-tick contracts ending at the newest price', () => {
        // Windows 2→5, 5→8 (indices): 99.5 vs 100.0 and 100.3 vs 99.5; index 0-1 are left over.
        const prices = [7, 7, 100.0, 99.8, 100.1, 99.5, 99.0, 99.2, 100.3];
        expect(nTickMoves(prices, 3)).toEqual([-1, 1]);
        expect(nTickMoves([100, 101, 99, 100], 3)).toEqual([0]); // a tie
        expect(nTickMoves([100, 101], 3)).toEqual([]);
    });
});

describe('tick duration', () => {
    it('is only read for durations in ticks', () => {
        expect(tickDuration(5, 't')).toBe(5);
        expect(tickDuration('3', 't')).toBe(3);
        expect(tickDuration(5, 's')).toBeNull();
        expect(tickDuration(0, 't')).toBeNull();
        expect(tickDuration(1.5, 't')).toBeNull();
    });

    const xml = (unit: string, duration: string) =>
        `<xml><block type="trade_definition_tradeoptions"><field name="DURATIONTYPE_LIST">${unit}</field><value name="DURATION">${duration}</value></block></xml>`;
    const shadow = (n: number) => `<shadow type="math_number"><field name="NUM">${n}</field></shadow>`;

    it('is read from the bot’s trade options', () => {
        expect(tickDurationFromXml(xml('t', shadow(3)))).toBe(3);
        expect(tickDurationFromXml(xml('m', shadow(3)))).toBeNull();
        // A number block over the shadow decides; a variable can't be read here.
        expect(
            tickDurationFromXml(
                xml('t', `${shadow(1)}<block type="math_number" id="a"><field name="NUM">5</field></block>`)
            )
        ).toBe(5);
        expect(
            tickDurationFromXml(
                xml('t', `${shadow(1)}<block type="variables_get" id="b"><field name="VAR">x</field></block>`)
            )
        ).toBeNull();
        expect(tickDurationFromXml(null)).toBeNull();
    });
});
