import { TFullHistoryTick } from '@/utils/signal-engine/types';
import { ATOM_RECENT, ATOM_WINDOW, atomSides, checkAtomFlow, readAtoms } from '../digit-atoms';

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
