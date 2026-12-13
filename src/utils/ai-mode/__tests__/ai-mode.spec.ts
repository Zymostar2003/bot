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

    it('counts the barrier digit against Under 7 and opens after 2 in a row', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_10', contract: 'DIGITUNDER', barrier: 7, label: 'UNDER 7' });
        const ticks = [tick(1, 100.02)];
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        // 7 is against (Under 7 loses on it), 3 is not and resets, then 7 and 9 make the pullback.
        [100.07, 100.03, 100.07].forEach((q, i) => {
            ticks.push(tick(2 + i, q));
            expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        });
        ticks.push(tick(5, 100.09));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);
    });

    it('lets everything through while unarmed or on another asset', () => {
        const ai = new AiMode();
        expect(ai.allowPurchase('R_10', [], 2)).toBe(true);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        for (let i = 0; i < AI_MODE_RUNS; i++) ai.onPurchased();
        expect(ai.allowPurchase('R_25', [tick(1, 100.01)], 2)).toBe(true);
    });

    it('waits for 3 digits in a row against Even before the first runs', () => {
        const ai = new AiMode();
        const notes: string[] = [];
        ai.notify = (_c, m) => notes.push(m);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        expect(ai.get()).toMatchObject({ waiting: true, bought: 0, batches: 0 });

        const ticks = [tick(1, 100.02)];
        // The first ask sets the starting point.
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        expect(notes[0]).toMatch(/before the first/);
        [100.01, 100.03].forEach((q, i) => {
            ticks.push(tick(2 + i, q));
            expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        });
        ticks.push(tick(4, 100.05));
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
        ticks.push(tick(2, 100.01), tick(3, 100.03), tick(4, 100.05));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);

        for (let i = 0; i < AI_MODE_RUNS; i++) {
            expect(ai.allowPurchase('R_10', [...ticks, tick(5 + i, 100.02)], 2)).toBe(true);
            ai.onPurchased();
        }
        expect(ai.get()).toMatchObject({ waiting: true, batches: 1 });

        const wait = [tick(10, 100.02)];
        expect(ai.allowPurchase('R_10', wait, 2)).toBe(false);
        // odd, odd, even (resets), odd, odd, odd
        [100.01, 100.03, 100.04, 100.05, 100.07].forEach((q, i) => {
            wait.push(tick(11 + i, q));
            expect(ai.allowPurchase('R_10', wait, 2)).toBe(false);
        });
        expect(ai.get().against).toBe(2);
        wait.push(tick(16, 100.09));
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
        ticks.push(tick(2, 9), tick(3, 9), tick(4, 8), tick(5, 7));
        expect(ai.allowPurchase('R_50', ticks, 2)).toBe(true);
    });

    it('disarms', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_10', contract: 'DIGITODD', barrier: null, label: 'ODD' });
        ai.disarm();
        expect(ai.is_armed).toBe(false);
    });
});
