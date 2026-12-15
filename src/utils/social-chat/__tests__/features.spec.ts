import {
    mentionQuery,
    mentions,
    parseCard,
    POLL_PREFIX,
    roomMood,
    roomNames,
    searchMessages,
    sessionText,
    tokenize,
    topChatter,
    tradesText,
    tradeText,
} from '../features';
import { hasLink, TChatMessage } from '../types';

const msg = (id: string, uid: string, name: string, text: string, ts: number): TChatMessage => ({
    id,
    uid,
    name,
    text,
    ts,
});

describe('social chat features', () => {
    it('writes trade results as cards and reads them back', () => {
        const won = tradeText({
            is_completed: true,
            profit: '0.95',
            currency: 'USD',
            display_name: 'Volatility 75 (1s) Index',
            contract_type: 'DIGITOVER',
            barrier: 3,
        });
        expect(won).toBe('🏆 Won +0.95 USD · Volatility 75 (1s) Index · Over 3');
        expect(parseCard(won as string)).toEqual({
            kind: 'trade',
            won: true,
            amount: '+0.95',
            currency: 'USD',
            market: 'Volatility 75 (1s) Index',
            detail: 'Over 3',
        });
        const lost = tradeText({
            is_completed: true,
            profit: -1,
            currency: 'USD',
            display_name: 'Step Index',
            contract_type: 'PUT',
        });
        expect(lost).toBe('💔 Lost -1.00 USD · Step Index · Fall');
        expect(parseCard(lost as string)).toMatchObject({ kind: 'trade', won: false, amount: '-1.00', detail: 'Fall' });
        expect(tradeText({ is_completed: false, profit: 1 })).toBeNull();
        // The rules refuse links: shared cards must never look like one.
        expect(hasLink(won as string)).toBe(false);
    });

    it('sums up a session', () => {
        const text = sessionText([
            { is_completed: true, profit: 0.95, currency: 'USD' },
            { is_completed: true, profit: '-1', currency: 'USD' },
            { is_completed: true, profit: 0.95, currency: 'USD' },
            { is_completed: false, profit: 0 },
        ]);
        expect(text).toBe('📊 Session · 3 trades · 2W 1L · 67% · +0.90 USD');
        expect(parseCard(text as string)).toEqual({
            kind: 'session',
            trades: 3,
            won: 2,
            lost: 1,
            rate: 67,
            profit: '+0.90',
            currency: 'USD',
        });
        expect(sessionText([])).toBeNull();
    });

    it('reads polls, and plain messages as no card', () => {
        expect(parseCard(`${POLL_PREFIX}V75 next 5 ticks?`)).toEqual({ kind: 'poll', question: 'V75 next 5 ticks?' });
        expect(parseCard(POLL_PREFIX)).toBeNull();
        expect(parseCard('I won 5 USD today')).toBeNull();
    });

    it('finds @mentions of people in the room and #tags', () => {
        const tokens = tokenize('@kevin m try #V75 now, mail@x no #a', ['Kevin M', 'Amina'], 'Kevin M');
        expect(tokens).toEqual([
            { type: 'mention', value: '@kevin m', me: true },
            { type: 'text', value: ' try ' },
            { type: 'tag', value: '#V75' },
            { type: 'text', value: ' now, mail@x no #a' },
        ]);
        expect(mentions('thanks @Amina!', 'Amina')).toBe(true);
        expect(mentions('thanks @Aminata', 'Amina')).toBe(false);
        expect(mentions('no mention', '')).toBe(false);
    });

    it('suggests names for the @ being typed', () => {
        expect(mentionQuery('hi @Ki')).toBe('Ki');
        expect(mentionQuery('@')).toBe('');
        expect(mentionQuery('hi @Kevin ')).toBe('Kevin ');
        expect(mentionQuery('mail@x')).toBeNull();
        expect(
            roomNames([msg('1', 'a', 'Amina', 'x', 1), msg('2', 'b', 'Kevin', 'x', 2), msg('3', 'a', 'Amina', 'x', 3)])
        ).toEqual(['Amina', 'Kevin']);
    });

    it('measures the room mood from recent 📈 and 📉 votes', () => {
        const now = 10 * 60 * 60 * 1000;
        const messages = [msg('old', 'a', 'A', 'x', 0), msg('new', 'b', 'B', 'x', now - 1000)];
        expect(roomMood(messages, {}, now)).toBeNull();
        expect(
            roomMood(messages, { old: { up: ['a', 'b', 'c'] }, new: { up: ['a'], down: ['b', 'c', 'd'] } }, now)
        ).toEqual({ up: 1, down: 3, bullish: 25 });
    });

    it('names the most active poster of the day, from 3 messages', () => {
        const now = 2 * 24 * 60 * 60 * 1000;
        const day = [msg('1', 'a', 'A', 'x', now), msg('2', 'a', 'A', 'x', now), msg('3', 'b', 'B', 'x', now)];
        expect(topChatter(day, now)).toBeNull();
        expect(topChatter([...day, msg('4', 'a', 'A', 'x', now)], now)).toBe('a');
        expect(topChatter([...day, msg('4', 'a', 'A', 'x', 0)], now)).toBeNull();
    });

    it('searches text and names', () => {
        const list = [msg('1', 'a', 'Amina', 'Over 3 on #V75', 1), msg('2', 'b', 'Kevin', 'hello', 2)];
        expect(searchMessages(list, '#v75').map(m => m.id)).toEqual(['1']);
        expect(searchMessages(list, 'kev').map(m => m.id)).toEqual(['2']);
        expect(searchMessages(list, '  ')).toBe(list);
    });

    it('writes a full receipt for a bot trade and reads every line back', () => {
        const text = tradeText(
            {
                is_completed: true,
                profit: -1,
                currency: 'USD',
                underlying: '1HZ100V',
                contract_type: 'DIGITUNDER',
                barrier: 6,
                buy_price: '1',
                tick_count: 1,
                entry_tick: '812.34',
                exit_tick: '812.37',
                date_start: '2026-12-15 21:25:03 GMT',
                contract_id: 99,
            },
            { '1HZ100V': 'Volatility 100 (1s) Index' }
        ) as string;
        expect(text).toBe(
            '💔 Lost -1.00 USD · Volatility 100 (1s) Index · Under 6 · Stake 1.00 · Ticks 1 · Entry 812.34 · Exit 812.37 · Time 21:25:03 GMT · Ref 99'
        );
        expect(text.length).toBeLessThanOrEqual(500);
        expect(hasLink(text)).toBe(false);
        expect(parseCard(text)).toEqual({
            kind: 'trade',
            won: false,
            amount: '-1.00',
            currency: 'USD',
            market: 'Volatility 100 (1s) Index',
            detail: 'Under 6',
            stake: '1.00',
            ticks: '1',
            entry: '812.34',
            exit: '812.37',
            time: '21:25:03 GMT',
            ref: '99',
        });
        // Without a name for the symbol, the symbol itself.
        expect(tradeText({ is_completed: true, profit: 1, currency: 'USD', underlying: 'R_10' })).toBe(
            '🏆 Won +1.00 USD · R_10'
        );
    });

    it('lists every trade in one message, the latest that fit when there are many', () => {
        const trade = (n: number, profit: number) => ({
            is_completed: true,
            profit,
            currency: 'USD',
            underlying: '1HZ25V',
            contract_type: 'PUT',
            transaction_ids: { buy: 46022800000 + n },
        });
        const text = tradesText([
            trade(3, 0.81),
            trade(2, -1),
            trade(1, 1.63),
            { is_completed: false, profit: 0 },
        ]) as string;
        expect(text).toBe(
            [
                '📋 Trades · 3 · 2W 1L · +1.44 USD',
                '+0.81 · 1HZ25V · Fall · 46022800003',
                '-1.00 · 1HZ25V · Fall · 46022800002',
                '+1.63 · 1HZ25V · Fall · 46022800001',
            ].join('\n')
        );
        expect(parseCard(text)).toEqual({
            kind: 'trades',
            count: 3,
            won: 2,
            lost: 1,
            profit: '+1.44',
            currency: 'USD',
            rows: [
                { profit: '+0.81', market: '1HZ25V', type: 'Fall', ref: '46022800003' },
                { profit: '-1.00', market: '1HZ25V', type: 'Fall', ref: '46022800002' },
                { profit: '+1.63', market: '1HZ25V', type: 'Fall', ref: '46022800001' },
            ],
        });
        expect(hasLink(text)).toBe(false);

        const many = Array.from({ length: 40 }, (_, i) => trade(i, i % 3 ? 0.81 : -1));
        const long = tradesText(many) as string;
        expect(long.length).toBeLessThanOrEqual(500);
        const card = parseCard(long);
        expect(card).toMatchObject({ kind: 'trades', count: 40 });
        const rows = card?.kind === 'trades' ? card.rows.length : 0;
        expect(rows).toBeGreaterThan(5);
        expect(rows).toBeLessThan(40);
        expect(long.split('\n')[0]).toContain(`latest ${rows}`);
        expect(tradesText([])).toBeNull();
    });
});
