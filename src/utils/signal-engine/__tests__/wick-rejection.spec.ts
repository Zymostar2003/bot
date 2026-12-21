import { TCandle } from '../types';
import { rejectionOf } from '../wick-rejection';

const c = (open: number, high: number, low: number, close: number, epoch = 0): TCandle => ({
    epoch,
    open,
    high,
    low,
    close,
});

describe('wick rejection shapes', () => {
    it('finds a dragonfly doji: almost no body and a long lower wick', () => {
        expect(rejectionOf(c(10, 10.05, 9, 10.05), undefined, 1)).toMatchObject({ pattern: 'dragonfly', dir: 1 });
    });

    it('finds a pin bar either way when its wick pokes past the candle before', () => {
        const bull = rejectionOf(c(10.2, 10.5, 9, 10.4), c(10, 10.5, 9.8, 10.2), 1);
        expect(bull).toMatchObject({ pattern: 'pin_bar', dir: 1 });
        expect(bull?.strength).toBeCloseTo(0.8);
        const bear = rejectionOf(c(9.8, 11, 9.5, 9.6), c(9.6, 10.2, 9.5, 10), 1);
        expect(bear).toMatchObject({ pattern: 'pin_bar', dir: -1 });
    });

    it('finds a hammer: a small body on top of a lower wick at least twice its size', () => {
        // The wick does not poke below the candle before, so it is not a pin bar.
        expect(rejectionOf(c(10, 10.35, 9.2, 10.3), c(9.5, 10.5, 9, 10), 1)).toMatchObject({
            pattern: 'hammer',
            dir: 1,
        });
    });

    it('marks nothing else', () => {
        // A long upper wick that stays under the candle before: no bearish pin bar, and no other bearish shape counts.
        expect(rejectionOf(c(9.8, 11, 9.5, 9.6), c(10, 12, 9.5, 11), 1)).toBeNull();
        expect(rejectionOf(c(10, 10.5, 9.5, 10.4), c(10, 10.5, 9.5, 10), 1)).toBeNull();
        expect(rejectionOf(c(10, 10, 10, 10), undefined, 1)).toBeNull();
        // Too small next to the average range.
        expect(rejectionOf(c(10, 10.05, 9, 10.05), undefined, 10)).toBeNull();
    });

    it('reads prices sent as strings', () => {
        const as_text = { open: '10', high: '10.05', low: '9', close: '10.05', epoch: 0 } as unknown as TCandle;
        expect(rejectionOf(as_text, undefined, 1)).toMatchObject({ pattern: 'dragonfly' });
    });
});
