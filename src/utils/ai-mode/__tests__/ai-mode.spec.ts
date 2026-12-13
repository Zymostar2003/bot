import { AI_MODE_PULLBACK, AI_MODE_RUNS, AiMode } from '../ai-mode';

// Quotes with 2 decimals, so the last digit is the second decimal.
const tick = (epoch: number, quote: number) => ({ epoch, quote });

describe('AI mode gate', () => {
    it('lets everything through while unarmed or on another asset', () => {
        const ai = new AiMode();
        expect(ai.allowPurchase('R_10', [], 2)).toBe(true);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        for (let i = 0; i < AI_MODE_RUNS; i++) ai.onPurchased();
        expect(ai.allowPurchase('R_25', [tick(1, 100.01)], 2)).toBe(true);
    });

    it(`buys ${AI_MODE_RUNS}, then waits for ${AI_MODE_PULLBACK} digits in a row against Even`, () => {
        const ai = new AiMode();
        const notes: string[] = [];
        ai.notify = (_c, m) => notes.push(m);
        ai.arm({ symbol: 'R_10', contract: 'DIGITEVEN', barrier: null, label: 'EVEN' });
        for (let i = 0; i < AI_MODE_RUNS; i++) {
            expect(ai.allowPurchase('R_10', [tick(i, 100.02)], 2)).toBe(true);
            ai.onPurchased();
        }
        expect(ai.get().waiting).toBe(true);

        const ticks = [tick(10, 100.02)];
        // First ask after the batch sets the starting point.
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        // odd, odd, even (resets), odd, odd, odd
        [100.01, 100.03, 100.04, 100.05, 100.07].forEach((q, i) => {
            ticks.push(tick(11 + i, q));
            expect(ai.allowPurchase('R_10', ticks, 2)).toBe(false);
        });
        expect(ai.get().against).toBe(2);
        ticks.push(tick(16, 100.09));
        expect(ai.allowPurchase('R_10', ticks, 2)).toBe(true);
        expect(ai.get()).toMatchObject({ waiting: false, bought: 0, batches: 1 });
        expect(notes).toHaveLength(2);
    });

    it('counts down moves against Rise, ignores flat ticks, and counts ticks missed between asks', () => {
        const ai = new AiMode();
        ai.arm({ symbol: 'R_50', contract: 'CALL', barrier: null, label: 'RISE' });
        for (let i = 0; i < AI_MODE_RUNS; i++) ai.onPurchased();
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
