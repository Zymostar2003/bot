import { createTickWatch, STALL_MS } from '../tick-watch';

const steady = (watch: ReturnType<typeof createTickWatch>, from: number, gap: number, count = 6) => {
    for (let i = 0; i < count; i++) watch.tick(from + i * gap);
    return from + (count - 1) * gap;
};

describe('tick watch', () => {
    it('calls a steady stream that went silent stalled', () => {
        const watch = createTickWatch();
        const last = steady(watch, 0, 1000);
        expect(watch.isStalled(last + STALL_MS)).toBe(false);
        expect(watch.isStalled(last + STALL_MS + 1)).toBe(true);
    });

    it('leaves a slow or closed market alone', () => {
        const slow = createTickWatch();
        const last = steady(slow, 0, 5000);
        expect(slow.isStalled(last + 60000)).toBe(false);
        const closed = createTickWatch();
        steady(closed, 0, 1000, 3);
        expect(closed.isStalled(100000)).toBe(false);
    });

    it('starts over after a reset', () => {
        const watch = createTickWatch();
        const last = steady(watch, 0, 1000);
        watch.reset();
        expect(watch.isStalled(last + 60000)).toBe(false);
    });
});
