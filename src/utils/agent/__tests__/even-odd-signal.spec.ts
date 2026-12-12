import { configureEvenOddBot } from '../even-odd-bot';
import {
    backtestSignal,
    evaluateSignal,
    evaluateSignalAt,
    isSupported,
    parityOf,
    prefixCounts,
} from '../even-odd-signal';

// 10 digits where 3 appears 3 times (30%) and the rest once or less; repeated so every window has
// the same make-up, which makes every window's Δ identical (perfect agreement).
const BLOCK = [3, 0, 3, 1, 3, 2, 4, 5, 6, 7];
const repeat = (n: number) => Array.from({ length: n }, (_, i) => BLOCK[i % BLOCK.length]);

const OPTIONS = { windows: [50, 20, 10], hot_window: 50 };

describe('even-odd signal', () => {
    it('tells even from odd', () => {
        expect(parityOf(4)).toBe('EVEN');
        expect(parityOf(7)).toBe('ODD');
    });

    it('fires when every window moves the same way by the same amount and a digit is above 11%', () => {
        // ...ends on 7 → 3: Δ = 30% − 10% = +20 in every window; digit 3 (odd) holds 30%.
        const digits = [...repeat(50), 3];
        const signal = evaluateSignal(digits, OPTIONS);
        expect(signal).not.toBeNull();
        expect(signal?.side).toBe('ODD');
        expect(signal?.hot_digit).toBe(3);
        expect(signal?.spread).toBeLessThanOrEqual(1.5);
    });

    it('stays quiet when the windows disagree', () => {
        // Last 10 digits are all evens except the final odd → short and long windows move differently.
        const digits = [...repeat(40), 0, 2, 4, 6, 8, 0, 2, 4, 6, 3];
        expect(evaluateSignal(digits, OPTIONS)).toBeNull();
    });

    it('stays quiet when no digit is above the hot share', () => {
        const flat = Array.from({ length: 50 }, (_, i) => i % 10);
        expect(evaluateSignal(flat, OPTIONS)).toBeNull();
    });

    it('stays quiet without enough history or when the digit repeats', () => {
        expect(evaluateSignal(repeat(20), OPTIONS)).toBeNull();
        expect(evaluateSignal([...repeat(50), 7], OPTIONS)).toBeNull();
    });

    it('signals even when the hot digit is even', () => {
        const even_block = [4, 1, 4, 3, 4, 5, 0, 7, 2, 9];
        const digits = [...Array.from({ length: 50 }, (_, i) => even_block[i % 10]), 4];
        expect(evaluateSignal(digits, OPTIONS)?.side).toBe('EVEN');
    });

    it('replays the rule over past ticks and scores the next digit', () => {
        const digits = [...repeat(50), 3, 0];
        const counts = prefixCounts(digits);
        expect(evaluateSignalAt(digits, counts, 50, OPTIONS)?.side).toBe('ODD');
        const result = backtestSignal(digits, OPTIONS);
        expect(result.samples).toBeGreaterThanOrEqual(1);
        expect(result.wins).toBeLessThanOrEqual(result.samples);
    });

    it('supports a signal with too little history or a hit rate of at least half', () => {
        expect(isSupported({ samples: 2, wins: 0 })).toBe(true);
        expect(isSupported({ samples: 10, wins: 5 })).toBe(true);
        expect(isSupported({ samples: 10, wins: 4 })).toBe(false);
    });
});

describe('configureEvenOddBot', () => {
    const XML = `<xml>
        <field name="MARKET_LIST">synthetic_index</field>
        <field name="SUBMARKET_LIST">random_index</field>
        <field name="SYMBOL_LIST">R_10</field>
        <field name="TRADETYPECAT_LIST">callput</field>
        <field name="TRADETYPE_LIST">callputequal</field>
        <field name="TYPE_LIST">both</field>
        <field name="PURCHASE_LIST">CALL</field>
        <field name="PURCHASE_LIST">PUT</field>
        <field name="NUM">1</field>
    </xml>`;

    it('sets the asset, Even/Odd trade type and the signalled side on every purchase', () => {
        const out = configureEvenOddBot(XML, {
            side: 'ODD',
            symbol: '1HZ100V',
            market: 'synthetic_index',
            submarket: 'random_index',
        });
        expect(out).toContain('<field name="SYMBOL_LIST">1HZ100V</field>');
        expect(out).toContain('<field name="TRADETYPECAT_LIST">digits</field>');
        expect(out).toContain('<field name="TRADETYPE_LIST">evenodd</field>');
        expect(out.match(/<field name="PURCHASE_LIST">DIGITODD<\/field>/g)).toHaveLength(2);
        expect(out).not.toContain('CALL');
        expect(out).toContain('<field name="NUM">1</field>');
    });
});
