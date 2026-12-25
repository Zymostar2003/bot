import { TFullHistoryTick } from '@/utils/signal-engine/types';
import {
    ATOM_RECENT,
    ATOM_WINDOW,
    atomSides,
    checkAtomFlow,
    contractHistory,
    digitSignal,
    gainingDigits,
    hitsToGreen,
    readAtoms,
    scanAtoms,
    signalWarnings,
} from '../digit-atoms';

const tick = (digit: number, diff = 1): TFullHistoryTick => ({ price: 100 + digit / 100, digit, diff, time: 0 });

// Deterministic pseudo-random digits.
const randomDigits = (n: number, seed = 7) => {
    let s = seed;
    return Array.from({ length: n }, () => {
        s = (s * 1103515245 + 12345) % 2147483648;
        return tick(Math.floor((s / 2147483648) * 10), s % 2 ? 1 : -1);
    });
};

describe('atomSides', () => {
    it('gives every digit a tenth and splits the contract sides fairly', () => {
        expect(atomSides('digits', null).map(s => s.fair)).toEqual(Array(10).fill(0.1));
        expect(atomSides('even_odd', null).map(s => s.key)).toEqual(['even', 'odd']);
        const [over, under] = atomSides('over_under', 3);
        expect([over.fair, under.fair]).toEqual([0.6, 0.3]);
        expect(over.has(tick(3)) || under.has(tick(3))).toBe(false);
        expect(atomSides('matches_differs', 5).map(s => s.fair)).toEqual([0.1, 0.9]);
    });
});

describe('contractHistory', () => {
    const ticks = (prices: number[]): TFullHistoryTick[] =>
        prices.map((price, i) => ({ price, digit: 0, diff: i ? price - prices[i - 1] : 0, time: i }));

    it('reads Rise/Fall as N-tick contracts (exit against the entry N ticks before) and digits tick by tick', () => {
        const history = ticks([7, 100.0, 99.8, 100.1, 99.5, 99.9, 99.0, 100.2]);
        const rise_fall = contractHistory(history, 'rise_fall', 3);
        expect(rise_fall.map(t => t.time)).toEqual([4, 7]);
        expect(rise_fall.map(t => Math.sign(t.diff))).toEqual([-1, 1]);
        expect(contractHistory(history, 'even_odd', 3)).toBe(history);
        expect(contractHistory(history, 'digits', 3)).toBe(history);
    });

    it('scores a 3-tick Fall that a one-tick reading would call a Rise', () => {
        // The exit 99.9 is above the tick before it but below the entry 100.0.
        const [contract] = contractHistory(ticks([100.0, 100.2, 99.8, 99.9]), 'rise_fall', 3);
        const [rise, fall] = atomSides('rise_fall', null);
        expect(rise.has(contract)).toBe(false);
        expect(fall.has(contract)).toBe(true);
    });
});

describe('readAtoms', () => {
    it('counts charge against the fair share over the last 1000 ticks', () => {
        // 1200 ticks: only the last 1000 count; digit 7 holds 200 of them, the rest 800 spread evenly.
        const history = [
            ...Array.from({ length: 200 }, () => tick(0)),
            ...Array.from({ length: 1000 }, (_, i) => tick(i < 200 ? 7 : i % 10)),
        ];
        const { atoms, ticks } = readAtoms(history, atomSides('digits', null));
        expect(ticks).toBe(ATOM_WINDOW);
        expect(atoms[7].charge).toBe(180); // 200 + 80 against 100
        expect(atoms[0].charge).toBe(-20);
    });

    it('flags the side that took over the latest ticks as gaining and names who gave', () => {
        const history = [
            ...Array.from({ length: 900 }, (_, i) => tick(i % 2)),
            ...Array.from({ length: ATOM_RECENT }, () => tick(2)),
        ];
        const sides = atomSides('even_odd', null);
        const reading = readAtoms(history, sides);
        expect(reading.taker?.key).toBe('even');
        expect(reading.giver?.key).toBe('odd');
        expect(reading.atoms[0].recent_count).toBe(ATOM_RECENT);
    });

    it('calls random ticks mostly stable', () => {
        const { atoms } = readAtoms(randomDigits(1000), atomSides('digits', null));
        expect(atoms.filter(a => a.state === 'stable').length).toBeGreaterThanOrEqual(5);
    });
});

describe('the digits giving and taking', () => {
    it('names up to three losing share fastest and three gaining fastest, strongest first', () => {
        const reading = readAtoms(randomDigits(1000, 11), atomSides('digits', null));
        const { givers, takers } = reading;
        expect(givers.length).toBeGreaterThan(1);
        expect(givers.length).toBeLessThanOrEqual(3);
        expect(takers.length).toBeGreaterThan(1);
        expect(takers.length).toBeLessThanOrEqual(3);
        givers.forEach(a => expect(a.flow_z).toBeLessThan(0));
        takers.forEach(a => expect(a.flow_z).toBeGreaterThan(0));
        // The fastest of each side first, and none faster left out.
        expect(givers.map(a => a.flow_z)).toEqual([...givers.map(a => a.flow_z)].sort((x, y) => x - y));
        expect(takers.map(a => a.flow_z)).toEqual([...takers.map(a => a.flow_z)].sort((x, y) => y - x));
        const rest = reading.atoms.filter(a => !givers.includes(a) && !takers.includes(a));
        rest.forEach(a => {
            expect(a.flow_z).toBeGreaterThanOrEqual(givers[givers.length - 1].flow_z);
            expect(a.flow_z).toBeLessThanOrEqual(takers[takers.length - 1].flow_z);
        });
    });
});

describe('checkAtomFlow', () => {
    it('finds no edge on random digits', () => {
        const check = checkAtomFlow(randomDigits(1000, 11), atomSides('digits', null));
        expect(check.gaining.samples).toBeGreaterThan(20);
        expect(Math.abs(check.gaining.held / check.gaining.samples - check.gaining.chance)).toBeLessThan(0.2);
        expect(check.gaining.chance).toBeGreaterThan(0.2);
        expect(check.gaining.chance).toBeLessThan(0.6);
    });

    it('rewards a gainer that keeps gaining', () => {
        // Digit 9 takes over from tick 500 onwards: once flagged, it keeps beating its share.
        const history = [...randomDigits(500, 3), ...randomDigits(500, 5).map((t, i) => (i % 2 ? tick(9) : t))];
        const check = checkAtomFlow(history, atomSides('digits', null));
        expect(check.gaining.held / check.gaining.samples).toBeGreaterThan(check.gaining.chance + 0.2);
    });
});

describe('scanAtoms', () => {
    it('ranks markets by their fastest gaining side and skips thin ones', () => {
        const calm = randomDigits(1000, 21);
        const surging = [...randomDigits(900, 23), ...Array.from({ length: ATOM_RECENT }, () => tick(4))];
        const rows = scanAtoms(
            new Map([
                ['R_10', calm],
                ['R_50', surging],
                ['R_25', randomDigits(50, 2)],
            ]),
            atomSides('even_odd', null)
        );
        expect(rows.map(r => r.symbol)).toEqual(['R_50', 'R_10']);
        expect(rows[0].top.key).toBe('even');
        expect(rows[0].top.state).toBe('gaining');
        expect(rows[0].giver?.key).toBe('odd');
    });
});

describe('digitSignal', () => {
    const atomsWithGaining = (gaining: number[]) =>
        readAtoms(randomDigits(1000, 5), atomSides('digits', null)).atoms.map(a => ({
            ...a,
            state: gaining.includes(Number(a.key)) ? ('gaining' as const) : ('stable' as const),
        }));

    it('signals the side holding 3 or more gaining digits', () => {
        expect(digitSignal(atomsWithGaining([0, 2, 8]), 'even_odd', null)).toMatchObject({
            key: 'even',
            digits: [0, 2, 8],
        });
        expect(digitSignal(atomsWithGaining([6, 7, 9, 1]), 'over_under', 5)).toMatchObject({
            label: 'Over 5',
            digits: [6, 7, 9],
        });
    });

    it('stays quiet below 3, on a tie, for the barrier digit and for other contracts', () => {
        expect(digitSignal(atomsWithGaining([0, 2]), 'even_odd', null)).toBeNull();
        expect(digitSignal(atomsWithGaining([0, 2, 4, 1, 3, 5]), 'even_odd', null)).toBeNull();
        expect(digitSignal(atomsWithGaining([5, 6, 7]), 'over_under', 5)).toBeNull();
        expect(digitSignal(atomsWithGaining([0, 2, 8]), 'rise_fall', null)).toBeNull();
    });

    it('puts markets with a signal first in the scan', () => {
        const surge = (digits: number[]) => [
            ...randomDigits(900, 31),
            ...Array.from({ length: ATOM_RECENT }, (_, i) => tick(digits[i % digits.length])),
        ];
        const rows = scanAtoms(
            new Map([
                ['R_10', randomDigits(1000, 21)],
                ['R_75', surge([1, 3, 5, 7])],
            ]),
            atomSides('even_odd', null),
            { contract_type: 'even_odd' }
        );
        expect(rows[0].symbol).toBe('R_75');
        expect(rows[0].signal?.key).toBe('odd');
    });
});

describe('digit signal matches the green digits everywhere', () => {
    const base = readAtoms(randomDigits(1000, 5), atomSides('digits', null)).atoms;
    const withGreen = (green: number[]) =>
        base.map(a => ({ ...a, state: green.includes(Number(a.key)) ? ('gaining' as const) : ('stable' as const) }));

    // Written independently of digitSignal: the side holding 3+ green digits and more than the other side.
    const expected = (green: number[], contract: 'even_odd' | 'over_under', barrier: number) => {
        const [a_name, b_name, in_a, in_b] =
            contract === 'even_odd'
                ? ['Even', 'Odd', (d: number) => d % 2 === 0, (d: number) => d % 2 === 1]
                : [`Over ${barrier}`, `Under ${barrier}`, (d: number) => d > barrier, (d: number) => d < barrier];
        const a = green.filter(in_a).length;
        const b = green.filter(in_b).length;
        if (a >= 3 && a > b) return a_name;
        if (b >= 3 && b > a) return b_name;
        return null;
    };

    it('agrees with the rule for every set of green digits, every barrier and both contracts', () => {
        for (let mask = 0; mask < 1024; mask++) {
            const green = Array.from({ length: 10 }, (_, d) => d).filter(d => mask & (1 << d));
            const atoms = withGreen(green);
            expect(gainingDigits(atoms)).toEqual(green);
            expect(digitSignal(atoms, 'even_odd', null)?.label ?? null).toBe(expected(green, 'even_odd', 0));
            for (let barrier = 0; barrier <= 9; barrier++) {
                const signal = digitSignal(atoms, 'over_under', barrier);
                expect(signal?.label ?? null).toBe(expected(green, 'over_under', barrier));
                signal?.digits.forEach(d => expect(green).toContain(d));
            }
            // No barrier picked: Over/Under 4, as in the trade box.
            expect(digitSignal(atoms, 'over_under', null)?.label ?? null).toBe(expected(green, 'over_under', 4));
        }
    });

    it('reports for every scanned market the same green digits as the Atoms view would show', () => {
        const markets = new Map(
            [3, 9, 17, 23, 41].map(seed => [
                `R_${seed}`,
                [
                    ...randomDigits(900, seed),
                    ...randomDigits(100, seed + 100).map((t, i) => (i % 3 ? t : tick(seed % 10))),
                ],
            ])
        );
        const rows = scanAtoms(markets, atomSides('over_under', 6), { contract_type: 'over_under', barrier: 6 });
        expect(rows).toHaveLength(5);
        rows.forEach(row => {
            const view = readAtoms(markets.get(row.symbol) as TFullHistoryTick[], atomSides('digits', null)).atoms;
            expect(row.gaining_digits).toEqual(gainingDigits(view));
            expect(row.signal).toEqual(digitSignal(view, 'over_under', 6));
        });
    });
});

describe('warnings: how close digits are to turning green', () => {
    const digitSides = atomSides('digits', null);
    const append = (history: TFullHistoryTick[], digits: number[]) => [...history, ...digits.map(digit => tick(digit))];
    const green = (history: TFullHistoryTick[]) => gainingDigits(readAtoms(history, digitSides).atoms);
    // Random histories whose last 100 ticks lean on a few digits, so some digits sit near the green line.
    const histories = Array.from({ length: 40 }, (_, seed) => [
        ...randomDigits(900, seed + 1),
        ...randomDigits(100, seed + 500).map((t, i) => (i % 4 ? t : tick((seed * 3 + i) % 10))),
    ]);

    it('says how many hits in a row each grey digit needs, exactly', () => {
        let shown = 0;
        histories.slice(0, 15).forEach(history => {
            hitsToGreen(history).forEach((hits, digit) => {
                if (hits === 0) expect(green(history)).toContain(digit);
                if (!hits) return;
                shown++;
                expect(green(append(history, Array(hits).fill(digit)))).toContain(digit);
                if (hits > 1) expect(green(append(history, Array(hits - 1).fill(digit)))).not.toContain(digit);
            });
        });
        expect(shown).toBeGreaterThan(10);
    });

    it('warns exactly about the digits whose next tick would fire a signal', () => {
        let warned = 0;
        (['even_odd', 'over_under'] as const).forEach(contract => {
            histories.forEach(history => {
                const now = digitSignal(readAtoms(history, digitSides).atoms, contract, 5);
                const warnings = signalWarnings(history, contract, 5);
                for (let digit = 0; digit <= 9; digit++) {
                    const next = digitSignal(readAtoms(append(history, [digit]), digitSides).atoms, contract, 5);
                    const listed = warnings.find(w => w.digits.includes(digit));
                    if (listed) {
                        warned++;
                        expect(next?.key).toBe(listed.key);
                    } else {
                        expect(next === null || next.key === now?.key).toBe(true);
                    }
                }
                warnings.forEach(w => expect(w.key).not.toBe(now?.key));
            });
        });
        expect(warned).toBeGreaterThan(0);
        expect(signalWarnings(histories[0], 'rise_fall', null)).toEqual([]);
    });
});
