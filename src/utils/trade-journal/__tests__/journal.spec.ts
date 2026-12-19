import {
    dayKey,
    digitBarrier,
    equityCurve,
    gridRange,
    groupByDay,
    monthGrid,
    monthStats,
    summarize,
    symbolFromShortcode,
    toJournalTrade,
    toJournalTrades,
    TProfitTableRow,
} from '../journal-data';
import { fetchClosedTrades, loadNotes, NOTES_KEY, TradeJournalStore, TSend } from '../journal-store';

// Epoch seconds of a local date and time (the journal groups trades by the trader's own day).
const at = (y: number, m: number, d: number, h = 12, min = 0) => Math.floor(new Date(y, m, d, h, min).getTime() / 1000);

const row = (buy_time: number, buy: number, sell: number, extra: Partial<TProfitTableRow> = {}): TProfitTableRow => ({
    contract_id: `${buy_time}${buy}${sell}`,
    contract_type: 'CALL',
    underlying_symbol: 'R_100',
    purchase_time: buy_time,
    sell_time: buy_time + 300,
    buy_price: buy,
    sell_price: sell,
    payout: 19.54,
    shortcode: 'CALL_R_100_19.54_1700000000_1700000300_S0P_0',
    longcode: 'Win payout if Volatility 100 Index is strictly higher than entry spot at 5 minutes after start.',
    ...extra,
});

describe('trade journal data', () => {
    it('reads a profit-table row: profit to the cent without float noise, ids, times and prices', () => {
        const trade = toJournalTrade(row(at(2026, 11, 18, 9, 30), 10, 19.54));
        expect(trade).toMatchObject({
            id: expect.any(String),
            contract_type: 'CALL',
            symbol: 'R_100',
            stake: 10,
            sell_price: 19.54,
            profit: 9.54,
            payout: 19.54,
        });
        expect(toJournalTrade(row(at(2026, 11, 18), 10, 0))?.profit).toBe(-10);
        expect(toJournalTrade({ ...row(at(2026, 11, 18), 1, 2), purchase_time: undefined })).toBeNull();
        expect(toJournalTrade({ ...row(at(2026, 11, 18), 1, 2), sell_price: undefined })).toBeNull();
        // String values, as some sockets send them.
        expect(toJournalTrade({ ...row(at(2026, 11, 18), 1, 2), buy_price: '0.35', sell_price: '0.6' })?.profit).toBe(
            0.25
        );
    });

    it('falls back to the shortcode for the market and contract type, and reads digit predictions', () => {
        expect(symbolFromShortcode('CALL_R_100_19.54_1700000000_1700000300_S0P_0')).toBe('R_100');
        expect(symbolFromShortcode('DIGITOVER_1HZ100V_1.9_1700000000_5T_4_0')).toBe('1HZ100V');
        expect(symbolFromShortcode('PUT_frxEURUSD_10_1700000000_1700003600_S0P_0')).toBe('frxEURUSD');
        expect(symbolFromShortcode('')).toBe('');
        const trade = toJournalTrade({
            ...row(at(2026, 11, 18), 1, 1.9),
            underlying_symbol: undefined,
            contract_type: undefined,
            shortcode: 'DIGITOVER_1HZ100V_1.9_1700000000_5T_4_0',
        });
        expect(trade).toMatchObject({ symbol: '1HZ100V', contract_type: 'DIGITOVER', barrier: '4' });
        expect(digitBarrier('DIGITMATCH', 'DIGITMATCH_R_10_18.18_1599574600_5T_7_0')).toBe('7');
        expect(
            digitBarrier('DIGITUNDER', '', 'Win payout if the last digit of Volatility 10 Index is less than 6')
        ).toBe('6');
        expect(digitBarrier('DIGITEVEN', 'DIGITEVEN_R_10_1.9_1599574600_5T_S0P_0')).toBeUndefined();
        expect(digitBarrier('CALL', 'CALL_R_100_19.54_1700000000_1700000300_S0P_0')).toBeUndefined();
    });

    it('lists each contract once, oldest first', () => {
        const a = row(at(2026, 11, 18, 10), 1, 2);
        const b = row(at(2026, 11, 18, 9), 1, 0);
        expect(toJournalTrades([a, b, a]).map(t => t.buy_time)).toEqual([at(2026, 11, 18, 9), at(2026, 11, 18, 10)]);
    });

    it('lays out a month Monday to Sunday, with the days around it greyed', () => {
        // December 2026 starts on a Tuesday and ends on a Thursday.
        const december = monthGrid(2026, 11);
        expect(december).toHaveLength(5);
        expect(december[0][0]).toMatchObject({ key: '2026-11-30', in_month: false });
        expect(december[0][1]).toMatchObject({ key: '2026-12-01', in_month: true });
        expect(december[4][6]).toMatchObject({ key: '2027-01-03', in_month: false });
        expect(december.flat().filter(d => d.in_month)).toHaveLength(31);
        // February 2027 starts on a Monday: exactly 4 weeks.
        expect(monthGrid(2027, 1)).toHaveLength(4);
        // A month needing 6 rows: August 2027 starts on a Sunday.
        expect(monthGrid(2027, 7)).toHaveLength(6);
        const { from, to } = gridRange(december);
        expect(from).toBe(at(2026, 10, 30, 0));
        expect(to).toBe(at(2027, 0, 4, 0) - 1);
    });

    it('groups trades by the local day they were bought on, across midnight', () => {
        const trades = toJournalTrades([
            row(at(2026, 11, 17, 23, 59), 1, 2),
            row(at(2026, 11, 18, 0, 1), 1, 0),
            row(at(2026, 11, 18, 15), 1, 1.95),
        ]);
        const days = groupByDay(trades);
        expect([...days.keys()]).toEqual(['2026-12-17', '2026-12-18']);
        expect(days.get('2026-12-18')).toHaveLength(2);
        expect(dayKey(at(2026, 11, 18, 0, 1))).toBe('2026-12-18');
    });

    it('works out win rate, profit factor, averages and extremes', () => {
        const trades = toJournalTrades([
            row(at(2026, 11, 1), 10, 19.5),
            row(at(2026, 11, 1, 13), 10, 0),
            row(at(2026, 11, 2), 5, 9.75),
            row(at(2026, 11, 3), 5, 5),
        ]);
        const stats = summarize(trades);
        expect(stats).toMatchObject({
            trades: 4,
            wins: 2,
            losses: 1,
            net: 4.25,
            gross_profit: 14.25,
            gross_loss: 10,
            stake: 30,
            win_rate: 0.5,
            avg_win: 7.125,
            avg_loss: 10,
            largest_win: 9.5,
            largest_loss: 10,
        });
        expect(stats.profit_factor).toBeCloseTo(1.425, 9);
        expect(summarize([])).toMatchObject({ trades: 0, win_rate: null, profit_factor: null, avg_win: null });
        expect(equityCurve(trades)).toEqual([9.5, -0.5, 4.25, 4.25]);
    });

    it("sums a month's trading days, green and red days, and its best and worst day", () => {
        const trades = toJournalTrades([
            row(at(2026, 10, 30), 1, 5), // November: not in December's numbers
            row(at(2026, 11, 1), 10, 19.5),
            row(at(2026, 11, 1, 14), 10, 0),
            row(at(2026, 11, 2), 5, 9.75),
            row(at(2026, 11, 3), 5, 0),
        ]);
        const stats = monthStats(trades, 2026, 11);
        expect(stats).toMatchObject({ trades: 4, trading_days: 3, green_days: 1, red_days: 2 });
        expect(stats.best_day).toEqual({ key: '2026-12-02', net: 4.75, trades: 1 });
        expect(stats.worst_day).toEqual({ key: '2026-12-03', net: -5, trades: 1 });
        expect(monthStats([], 2026, 11)).toMatchObject({ trading_days: 0, best_day: null, worst_day: null });
    });
});

describe('trade journal loading and notes', () => {
    beforeEach(() => localStorage.clear());

    // A profit table of `count` trades, answered page by page as Deriv does.
    const fakeDeriv = (rows: TProfitTableRow[]) => {
        const requests: Record<string, unknown>[] = [];
        const send: TSend = async request => {
            requests.push(request);
            const offset = request.offset as number;
            const limit = request.limit as number;
            return { profit_table: { transactions: rows.slice(offset, offset + limit) } };
        };
        return { send, requests };
    };

    it('reads every page of the period, asking with the profit table fields Deriv expects', async () => {
        const rows = Array.from({ length: 25 }, (_, i) => row(at(2026, 11, 1) + i * 60, 1, i % 2 ? 2 : 0));
        const { send, requests } = fakeDeriv(rows);
        const result = await fetchClosedTrades(send, 100, 200, 10);
        expect(result.rows).toHaveLength(25);
        expect(result.complete).toBe(true);
        expect(requests.map(r => r.offset)).toEqual([0, 10, 20]);
        expect(requests[0]).toEqual({
            profit_table: 1,
            description: 1,
            date_from: '100',
            date_to: '200',
            limit: 10,
            offset: 0,
            sort: 'ASC',
        });
        const capped = await fetchClosedTrades(send, 100, 200, 10, 2);
        expect(capped).toMatchObject({ complete: false });
        expect(capped.rows).toHaveLength(20);
    });

    it('passes on the reason Deriv refused', async () => {
        const refusing: TSend = async () => ({ error: { code: 'AuthorizationRequired', message: 'Please log in.' } });
        await expect(fetchClosedTrades(refusing, 1, 2)).rejects.toMatchObject({ error: { message: 'Please log in.' } });
    });

    const storeWith = (rows: TProfitTableRow[], today = new Date(2026, 11, 18, 10)) => {
        const deriv = fakeDeriv(rows);
        const store = new TradeJournalStore(
            async () => deriv.send,
            () => today
        );
        return { store, deriv };
    };

    it('loads the month on the calendar for the account and keeps it, until refreshed', async () => {
        const { store, deriv } = storeWith([
            row(at(2026, 11, 18, 9), 10, 19.5),
            row(at(2026, 11, 18, 11), 10, 0),
            row(at(2026, 11, 2), 5, 9.75),
            row(at(2026, 9, 2), 5, 9.75), // October: outside December's calendar
        ]);
        store.open('VRTC1', 'USD');
        await store.load();
        await new Promise(r => setTimeout(r, 0));
        expect(store.trades).toHaveLength(3);
        expect(store.selected_day).toBe('2026-12-18');
        expect(store.selected_trades).toHaveLength(2);
        expect(store.month_stats.net).toBe(4.25);
        expect(store.max_abs_day).toBe(4.75);
        const asked = deriv.requests.length;
        store.shiftMonth(-1);
        store.shiftMonth(1);
        await new Promise(r => setTimeout(r, 0));
        expect(store.selected_day).toBe('2026-12-18');
        // November was fetched once; December came from the cache.
        expect(deriv.requests.length).toBe(asked + 1);
        await store.load(true);
        expect(deriv.requests.length).toBe(asked + 2);
    });

    it('moves the calendar when a greyed day of the next month is picked, and back to today', async () => {
        const { store } = storeWith([]);
        store.open('VRTC1', 'USD');
        store.selectDay('2027-01-02');
        expect([store.year, store.month, store.selected_day]).toEqual([2027, 0, '2027-01-02']);
        store.goToToday();
        expect([store.year, store.month, store.selected_day]).toEqual([2026, 11, '2026-12-18']);
    });

    it('shows why the trades could not be loaded', async () => {
        const store = new TradeJournalStore(async () => {
            throw new Error('Not connected to your Deriv account yet.');
        });
        store.open('VRTC1', 'USD');
        await new Promise(r => setTimeout(r, 0));
        expect(store.error).toBe('Not connected to your Deriv account yet.');
        expect(store.is_loading).toBe(false);
    });

    it("saves each account's notes, tags, rating and trade notes in this browser", () => {
        const { store } = storeWith([]);
        store.open('VRTC1', 'USD');
        store.setDayNote('2026-12-18', 'Waited for the 30m doji cross.');
        store.toggleTag('2026-12-18', 'followed_plan');
        store.toggleTag('2026-12-18', 'fomo');
        store.toggleTag('2026-12-18', 'fomo');
        store.setRating('2026-12-18', 4);
        store.setTradeNote('123', 'Entered late.');
        expect(loadNotes('VRTC1')).toEqual({
            days: { '2026-12-18': { note: 'Waited for the 30m doji cross.', tags: ['followed_plan'], rating: 4 } },
            trades: { '123': 'Entered late.' },
        });
        // Another account has its own journal.
        store.setAccount('CR90', 'USD');
        expect(store.notes).toEqual({ days: {}, trades: {} });
        store.setAccount('VRTC1', 'USD');
        expect(store.selected_journal.rating).toBe(4);
        // Clearing everything removes the day.
        store.setRating('2026-12-18', 4);
        store.setDayNote('2026-12-18', ' ');
        store.toggleTag('2026-12-18', 'followed_plan');
        store.setTradeNote('123', '');
        expect(loadNotes('VRTC1')).toEqual({ days: {}, trades: {} });
        expect(Object.keys(JSON.parse(localStorage.getItem(NOTES_KEY) as string))).toEqual(['VRTC1']);
    });
});
