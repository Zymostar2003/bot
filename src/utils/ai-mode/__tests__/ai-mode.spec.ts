import { AI_MODE_RUNS, AiMode, aiModePullback } from '../ai-mode';

// Quotes with 2 decimals, so the last digit is the second decimal.
const tick = (epoch: number, quote: number) => ({ epoch, quote });

describe('AI mode gate', () => {
    it('needs 2 ticks against for Over 0/1/2 and Under 9/8/7, 3 for the rest', () => {
        const plan = (contract: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'CALL', barrier: number | null) => ({
            contract,
            barrier,
        });
        [0, 1, 2].forEach(b => expect(aiModePullback(plan('DIGITOVER', b))).toBe(2));
        [7, 8, 9].forEach(b => expect(aiModePullback(plan('DIGITUNDER', b))).toBe(2));
        [3, 5, 8].forEach(b => expect(aiModePullback(plan('DIGITOVER', b))).toBe(3));
        [1, 4, 6].forEach(b => expect(aiModePullback(plan('DIGITUNDER', b))).toBe(3));
        expect(aiModePullback(plan('DIGITEVEN', null))).toBe(3);
        expect(aiModePullback(plan('CALL', null))).toBe(3);
    });

    it('counts the barrier digit against Under 7: 2 against, 2 for, 2 against, then it buys', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_10', contract: 'DIGITUNDER', barrier: 7, label: 'UNDER 7' });
        const ticks = [tick(1, 100.02)];
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        // 7 is against (Under 7 loses on it), 3 is not and resets, then 7 and 9 make pullback 1; 2 and 4 confirm;
        // 8 and 7 make pullback 2.
        [100.07, 100.03, 100.07, 100.09, 100.02, 100.04, 100.08].forEach((q, i) => {
            ticks.push(tick(2 + i, q));
            expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        });
        expect(ai.get().pullback.stage).toBe('second');
        ticks.push(tick(9, 100.07));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);
    });

    it('lets everything through while unarmed or on another asset', () => {
        const ai = new AiMode();
        expect(ai.allowPurchase('R_10', [], 2)).toBe(true);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        for (let i = 0; i < AI_MODE_RUNS; i++) ai.onPurchased();
        expect(ai.allowPurchase('R_25', [tick(1, 100.01)], 2)).toBe(true);
    });

    it('waits for the double pullback on Even before the first runs', () => {
        const ai = new AiMode();
        const notes: string[] = [];
        ai.notify = (_c, m) => notes.push(m);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        expect(ai.get()).toMatchObject({ waiting: true, bought: 0, batches: 0 });

        const ticks = [tick(1, 100.02)];
        // The first ask sets the starting point.
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        expect(notes[0]).toMatch(/before the first/);
        // 3 odd, 2 even, 2 odd.
        [100.01, 100.03, 100.05, 100.04, 100.06, 100.07].forEach((q, i) => {
            ticks.push(tick(2 + i, q));
            expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        });
        ticks.push(tick(8, 100.09));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);
        expect(ai.get()).toMatchObject({ waiting: false, bought: 0, batches: 0 });
    });

    it(`buys ${AI_MODE_RUNS} after each pullback, then waits again`, () => {
        const ai = new AiMode();
        const notes: string[] = [];
        ai.notify = (_c, m) => notes.push(m);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        const ticks = [tick(1, 100.02)];
        ai.allowPurchase('R_10', ticks, 2);
        ticks.push(tick(2, 100.01), tick(3, 100.03), tick(4, 100.05), tick(5, 100.04), tick(6, 100.06));
        ticks.push(tick(7, 100.07), tick(8, 100.09));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);

        for (let i = 0; i < AI_MODE_RUNS; i++) {
            expect(ai.allowPurchase('R_10', [...ticks, tick(9 + i, 100.02)], 2)).toBe(true);
            ai.onPurchased();
        }
        expect(ai.get()).toMatchObject({ waiting: true, batches: 1 });

        const wait = [tick(20, 100.02)];
        expect(ai.allowPurchase('R_10', wait, 2)).toBe(false);
        // odd, odd, even (resets), odd, odd, odd
        // odd, odd, even (resets), odd, odd, odd (pullback 1), even, even, odd, odd (pullback 2)
        [100.01, 100.03, 100.04, 100.05, 100.07].forEach((q, i) => {
            wait.push(tick(21 + i, q));
            expect(ai.allowPurchase('R_10', wait, 2)).toBe(false);
        });
        expect(ai.get().against).toBe(2);
        [100.09, 100.02, 100.04, 100.01].forEach((q, i) => {
            wait.push(tick(26 + i, q));
            expect(ai.allowPurchase('R_10', wait, 2)).toBe(false);
        });
        wait.push(tick(30, 100.03));
        expect(ai.allowPurchase('R_10', wait, 2)).toBe(true);
        expect(ai.get()).toMatchObject({ waiting: false, bought: 0, batches: 1 });
        // First wait, its pullback, the batch done, its pullback: the "before the first" note only once.
        expect(notes).toHaveLength(4);
        expect(notes.filter(n => /before the first/.test(n))).toHaveLength(1);
    });

    it('counts down moves against Rise, ignores flat ticks, and counts ticks missed between asks', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_50', contract: 'CALL', barrier: null, label: 'RISE' });
        const ticks = [tick(1, 10)];
        expect(ai.allowPurchase('R_50', ticks, 2)).toBe(false);
        // down, flat (ignored), down, down: pullback 1; up, up; down, down: pullback 2.
        ticks.push(tick(2, 9), tick(3, 9), tick(4, 8), tick(5, 7), tick(6, 8), tick(7, 9), tick(8, 8));
        expect(ai.allowPurchase('R_50', ticks, 2)).toBe(false);
        ticks.push(tick(9, 7));
        expect(ai.allowPurchase('R_50', ticks, 2)).toBe(true);
    });

    it('disarms', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_10', contract: 'DIGITODD', barrier: null, label: 'ODD' });
        ai.disarm();
        expect(ai.is_armed).toBe(false);
    });
});
