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
import {
    fetchPage,
    loadNotes,
    NOTES_KEY,
    pageCursor,
    quietBound,
    TJournalCache,
    TradeJournalStore,
    TSend,
} from '../journal-store';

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

    type TBy = 'purchase_time' | 'sell_time';
    const OFFSET_ERROR = {
        code: 'InputValidationFailed',
        message: 'offset is too big, adjust the date_from or date_to instead',
    };
    const RATE_LIMIT = { code: 'RateLimit', message: 'You have reached the rate limit for profit_table.' };

    // Deriv's profit table as the journal met it: newest first (oldest first when asked, unless `ignore_sort`),
    // filtered by one of the two times, refusing offsets, and refusing requests that come too often (the `limited`
    // request numbers).
    const fakeDeriv = (
        rows: TProfitTableRow[],
        {
            by = 'purchase_time' as TBy,
            limited = [] as number[],
            dropped = [] as number[],
            to_exclusive = false,
            ignore_sort = false,
        } = {}
    ) => {
        const requests: Record<string, unknown>[] = [];
        const send: TSend = async request => {
            requests.push(request);
            // The connection dropped while this request was out (as appId.js fails it).
            if (dropped.includes(requests.length))
                throw { error: { code: 'DisconnectError', message: 'The connection to the server was lost.' } };
            if (request.offset) return { error: OFFSET_ERROR };
            if (limited.includes(requests.length)) return { error: RATE_LIMIT };
            const from = Number(request.date_from);
            const to = Number(request.date_to);
            const list = rows
                .filter(r => Number(r[by]) >= from && (to_exclusive ? Number(r[by]) < to : Number(r[by]) <= to))
                .sort(
                    (a, b) =>
                        Number(b[by]) - Number(a[by]) || String(b.contract_id).localeCompare(String(a.contract_id))
                );
            if (request.sort === 'ASC' && !ignore_sort) list.reverse();
            return { profit_table: { transactions: list.slice(0, Number(request.limit)) } };
        };
        return { send, requests, rows };
    };

    // `count` trades spread over December 1 to 18, several in the same second, some held for hours (past midnight).
    // `count` trades spread over December 1 to 18, three bought in each second (so pages end inside a second), some
    // held for hours (past midnight).
    const busyMonth = (count: number) =>
        Array.from({ length: count }, (_, i) => {
            const slot = Math.floor(i / 3);
            const buy = at(2026, 11, 1, 0) + Math.floor((slot * (17 * 86400 + 36000)) / Math.ceil(count / 3));
            return row(buy, 1, i % 3 ? 1.95 : 0, {
                contract_id: `c${i}`,
                sell_time: buy + (slot % 50 === 0 ? 7 * 3600 : 6),
            });
        });
    const boughtIn = (rows: TProfitTableRow[], y: number, m: number) =>
        rows.filter(r => {
            const date = new Date(Number(r.purchase_time) * 1000);
            return date.getFullYear() === y && date.getMonth() === m;
        });

    const storeWith = (
        rows: TProfitTableRow[],
        {
            by = 'purchase_time' as TBy,
            limited = [] as number[],
            dropped = [] as number[],
            to_exclusive = false,
            ignore_sort = false,
            today = new Date(2026, 11, 18, 10),
            batch_pages = undefined as number | undefined,
            cache = null as TJournalCache | null,
        } = {}
    ) => {
        const deriv = fakeDeriv(rows, { by, limited, dropped, to_exclusive, ignore_sort });
        const waits: number[] = [];
        const connects = { count: 0 };
        const store = new TradeJournalStore(
            async () => {
                connects.count += 1;
                return deriv.send;
            },
            {
                now: () => today,
                sleep: async ms => {
                    waits.push(ms);
                },
                load_delay_ms: 10,
                refresh_gap_ms: 0,
                batch_pages,
                cache,
            }
        );
        return { store, deriv, waits, connects };
    };

    // This browser's store for months read, in memory (saved as JSON, as IndexedDB would copy it).
    const memoryCache = () => {
        const saved = new Map<string, string>();
        const cache: TJournalCache = {
            get: async key => (saved.has(key) ? JSON.parse(saved.get(key) as string) : null),
            set: async (key, value) => {
                saved.set(key, JSON.stringify(value));
            },
        };
        return { saved, cache };
    };

    // `per_day` trades on each of December 15 to 18 from 1 am, a minute apart, and none earlier in the month.
    const lateMonth = (per_day: number) =>
        Array.from({ length: 4 * per_day }, (_, i) => {
            const buy = at(2026, 11, 15 + Math.floor(i / per_day), 1) + (i % per_day) * 60;
            return row(buy, 1, i % 2 ? 1.95 : 0, { contract_id: `late${i}`, sell_time: buy + 5 });
        });

    const settle = () => new Promise(resolve => setTimeout(resolve, 30));

    it('asks for one page newest first, without an offset, and says where the next page starts', async () => {
        const rows = Array.from({ length: 7 }, (_, i) => row(1000 + i * 10, 1, 2, { contract_id: `c${i}` }));
        const { send, requests } = fakeDeriv(rows);
        const page = await fetchPage(send, 1000, 2000, 5);
        expect(requests[0]).toEqual({
            profit_table: 1,
            description: 1,
            date_from: '1000',
            date_to: '2000',
            limit: 5,
            sort: 'DESC',
        });
        expect(page.rows.map(r => r.purchase_time)).toEqual([1060, 1050, 1040, 1030, 1020]);
        // The rows also run in sell order (all held 5 minutes): go on from the last sell time, one second on.
        expect(page).toMatchObject({ complete: false, next_to: 1320 + 1 });
        const last = await fetchPage(send, 1000, 1020, 5);
        expect(last).toMatchObject({ complete: true, next_to: null });
    });

    it('goes on from the time that orders the page, or stops when neither does', () => {
        const by_buy = [row(300, 1, 2, { sell_time: 900 }), row(200, 1, 2, { sell_time: 950 })];
        expect(pageCursor(by_buy)).toBe(200);
        const by_sell = [row(100, 1, 2, { sell_time: 900 }), row(200, 1, 2, { sell_time: 800 })];
        expect(pageCursor(by_sell)).toBe(800);
        const neither = [
            row(300, 1, 2, { sell_time: 400 }),
            row(100, 1, 2, { sell_time: 900 }),
            row(200, 1, 2, { sell_time: 500 }),
        ];
        expect(pageCursor(neither)).toBeNull();
    });

    it('passes on the reason Deriv refused', async () => {
        const refusing: TSend = async () => ({ error: { code: 'AuthorizationRequired', message: 'Please log in.' } });
        await expect(fetchPage(refusing, 1, 2)).rejects.toMatchObject({ error: { message: 'Please log in.' } });
    });

    it.each([
        ['purchase_time', false],
        ['purchase_time', true],
        ['sell_time', false],
        ['sell_time', true],
    ] as [TBy, boolean][])(
        'reads a month of 1,234 trades page by page, every trade once (profit table by %s, date_to exclusive: %s)',
        async (by, to_exclusive) => {
            const rows = busyMonth(1234);
            const { store, deriv } = storeWith(rows, { by, to_exclusive });
            store.open('VRTC1', 'USD');
            await settle();
            expect(deriv.requests.every(r => r.offset === undefined)).toBe(true);
            expect(deriv.requests.length).toBeGreaterThanOrEqual(3);
            expect(store.entry?.complete).toBe(true);
            expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
            expect(new Set(store.trades.map(t => t.id)).size).toBe(store.trades.length);
            expect(store.selected_trades.length).toBe(
                rows.filter(r => dayKey(Number(r.purchase_time)) === '2026-12-18').length
            );
            expect(store.unread_days).toBe(0);
            expect(store.days_view.get('2026-12-03')?.status).toBe('loaded');
        }
    );

    it('reads a very busy month to its first day by itself', async () => {
        const rows = busyMonth(10600);
        const { store, deriv } = storeWith(rows);
        store.open('VRTC1', 'USD');
        await settle();
        expect(deriv.requests.length).toBeGreaterThan(21);
        expect(store.entry?.complete).toBe(true);
        expect(store.unread_days).toBe(0);
        expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
    });

    it('stops a month after a batch, then loads a day on its own or the rest of the month', async () => {
        const rows = busyMonth(1700);
        const { store, deriv } = storeWith(rows, { batch_pages: 3 });
        store.open('VRTC1', 'USD');
        await settle();
        // Three pages, and the look for the month's oldest trade after the first.
        expect(deriv.requests).toHaveLength(4);
        expect(store.entry).toMatchObject({ complete: false });
        expect(store.can_load_more).toBe(true);
        expect(store.unread_days).toBeGreaterThan(0);
        expect(store.days_view.get('2026-12-18')?.status).toBe('loaded');
        expect(store.days_view.get('2026-12-01')?.status).toBe('not_loaded');
        // Picking an earlier day reads just that day.
        store.selectDay('2026-12-01');
        expect(store.selected.status).toBe('loading');
        await settle();
        const first_day = rows.filter(r => dayKey(Number(r.purchase_time)) === '2026-12-01');
        expect(store.selected).toMatchObject({ status: 'loaded' });
        expect(store.selected_trades).toHaveLength(first_day.length);
        // "Load more" reads on to the start of the month.
        await store.loadMore();
        await settle();
        expect(store.entry?.complete).toBe(true);
        expect(store.unread_days).toBe(0);
        expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
    });

    it('waits when Deriv says it is asked too often, and carries on', async () => {
        const rows = busyMonth(1200);
        // Request 2 looks for the month's oldest trade: 3 and 4 are the second page.
        const { store, waits } = storeWith(rows, { limited: [3, 4] });
        store.open('VRTC1', 'USD');
        await settle();
        expect(waits).toEqual([15000, 30000]);
        expect(store.error).toBe('');
        expect(store.wait_until).toBe(0);
        expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
    });

    it('waits for the connection when it drops mid-read, and carries on from the same page', async () => {
        const rows = busyMonth(1200);
        const { store, waits, deriv, connects } = storeWith(rows, { dropped: [3, 4] });
        store.open('VRTC1', 'USD');
        await settle();
        expect(waits).toEqual([3000, 5000]);
        expect(connects.count).toBe(3); // signs in again after each drop
        expect(store).toMatchObject({ error: '', wait_until: 0, wait_reason: '' });
        expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
        // The page that failed is asked for again, not skipped.
        expect(deriv.requests[3]).toEqual(deriv.requests[2]);
    });

    it('waits for a connection that is not up yet, then gives up with a Try again', async () => {
        const waits: number[] = [];
        const store = new TradeJournalStore(
            async () => {
                throw { error: { code: 'NotConnected', message: 'Not connected to your Deriv account yet.' } };
            },
            {
                now: () => new Date(2026, 11, 18, 10),
                sleep: async ms => {
                    waits.push(ms);
                },
                load_delay_ms: 10,
                refresh_gap_ms: 0,
            }
        );
        store.open('VRTC1', 'USD');
        await settle();
        expect(waits).toEqual([3000, 5000, 10000, 15000, 20000]);
        expect(store.error).toBe('Not connected to your Deriv account yet.');
        expect(store.is_loading).toBe(false);
    });

    it('gives up after waiting a few times, keeping what it read, and tries again', async () => {
        const rows = busyMonth(1200);
        const { store, deriv } = storeWith(rows, { limited: [3, 4, 5, 6, 7, 8] });
        store.open('VRTC1', 'USD');
        await settle();
        expect(store).toMatchObject({ error_code: 'RateLimit', is_loading: false });
        expect(store.trades.length).toBe(500);
        expect(store.days_view.get('2026-12-18')?.status).toBe('loaded');
        await store.retry();
        await settle();
        expect(store.error).toBe('');
        expect(store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
        expect(deriv.requests.every(r => r.offset === undefined)).toBe(true);
    });

    it("shows the days before the month's first trade as empty at once, before the rest of it is read", async () => {
        const rows = lateMonth(400);
        const { store, deriv } = storeWith(rows, { batch_pages: 1, today: new Date(2026, 11, 18, 22) });
        store.open('VRTC1', 'USD');
        await settle();
        // After the newest page, one row of the whole month oldest first.
        expect(deriv.requests[1]).toEqual({
            profit_table: 1,
            date_from: String(at(2026, 11, 1, 0)),
            date_to: String(at(2027, 0, 1, 0) - 1 + 3600),
            limit: 1,
            sort: 'ASC',
        });
        expect(store.entry?.complete).toBe(false);
        ['2026-12-01', '2026-12-09', '2026-12-14'].forEach(key =>
            expect(store.days_view.get(key)).toEqual({ trades: [], status: 'loaded' })
        );
        expect(store.days_view.get('2026-12-15')?.status).not.toBe('loaded');
        expect(store.days_view.get('2026-12-18')?.status).toBe('loaded');
        // Only the 15th to the 17th wait for the read.
        expect(store.unread_days).toBe(3);
        // "Load more" reads a batch (one page here) at a time, to the 15th.
        for (let presses = 0; presses < 5 && store.can_load_more; presses++) {
            await store.loadMore();
            await settle();
        }
        expect(store.entry?.complete).toBe(true);
        expect(store.unread_days).toBe(0);
        expect(store.month_stats.trades).toBe(1600);
    });

    it('marks no day empty from a trade Deriv did not send oldest first, or from a trade on the 1st', async () => {
        const { store } = storeWith(lateMonth(400), {
            batch_pages: 1,
            ignore_sort: true,
            today: new Date(2026, 11, 18, 22),
        });
        store.open('VRTC1', 'USD');
        await settle();
        expect(store.days_view.get('2026-12-14')?.status).toBe('not_loaded');
        const newest = [row(at(2026, 11, 18), 1, 2)];
        expect(quietBound(row(at(2026, 11, 18), 1, 2), newest, at(2026, 11, 1, 0))).toBeNull();
        expect(quietBound(row(at(2026, 11, 1, 0, 30), 1, 2), newest, at(2026, 11, 1, 0))).toBeNull();
        expect(quietBound(null, newest, at(2026, 11, 1, 0))).toBeNull();
        // By sell time, a contract may have been bought up to an hour before its sale.
        expect(quietBound(row(at(2026, 11, 9), 1, 2, { sell_time: at(2026, 11, 9) + 5 }), newest, 0)).toBe(
            at(2026, 11, 9) + 5 - 3600
        );
    });

    it('opens again on a month kept in this browser, asking Deriv only for what closed since', async () => {
        const rows = busyMonth(1234);
        const { saved, cache } = memoryCache();
        const first = storeWith(rows, { cache });
        first.store.open('VRTC1', 'USD');
        await settle();
        expect(first.store.entry?.complete).toBe(true);
        expect(saved.size).toBe(0); // saved a little later, or when the journal closes
        first.store.close();
        await settle();
        expect(saved.size).toBe(1);

        // Opened again later, after one more trade closed.
        const later = [...rows, row(at(2026, 11, 18, 9, 30), 2, 3.9, { contract_id: 'later' })];
        const second = storeWith(later, { cache });
        second.store.open('VRTC1', 'USD');
        await settle();
        expect(second.deriv.requests).toHaveLength(1);
        expect(Number(second.deriv.requests[0].date_from)).toBe(at(2026, 11, 18, 10) - 3600);
        expect(second.store.entry?.complete).toBe(true);
        expect(second.store.unread_days).toBe(0);
        expect(second.store.month_stats.trades).toBe(boughtIn(later, 2026, 11).length);
        expect(new Set(second.store.trades.map(t => t.id)).size).toBe(second.store.trades.length);

        // A past month kept in this browser needs no request at all.
        const { store: third, deriv } = storeWith([row(at(2026, 10, 2), 5, 9.75)], { cache });
        third.open('VRTC1', 'USD');
        await settle();
        third.shiftMonth(-1);
        await settle();
        third.close();
        await settle();
        const fourth = storeWith([], { cache });
        fourth.store.open('VRTC1', 'USD');
        fourth.store.shiftMonth(-1);
        await settle();
        expect(fourth.deriv.requests.filter(r => Number(r.date_from) < at(2026, 11, 1, 0))).toHaveLength(0);
        expect(fourth.store.month_stats).toMatchObject({ trades: 1, net: 4.75 });
        expect(deriv.requests.length).toBeGreaterThan(0);
    });

    it('carries on a month from where its read stopped last time', async () => {
        const rows = busyMonth(1700);
        const { cache } = memoryCache();
        const first = storeWith(rows, { cache, batch_pages: 2 });
        first.store.open('VRTC1', 'USD');
        await settle();
        expect(first.store.entry).toMatchObject({ complete: false, pages: 2 });
        const stopped_at = first.store.entry?.next_to;
        first.store.close();
        await settle();

        const second = storeWith(rows, { cache });
        second.store.open('VRTC1', 'USD');
        await settle();
        // What closed since the last read, then the rest of the month from where that read stopped.
        expect(Number(second.deriv.requests[0].date_from)).toBe(at(2026, 11, 18, 10) - 3600);
        expect(Number(second.deriv.requests[1].date_to)).toBe(stopped_at);
        expect(second.store.entry?.complete).toBe(true);
        expect(second.store.month_stats.trades).toBe(boughtIn(rows, 2026, 11).length);
        expect(new Set(second.store.trades.map(t => t.id)).size).toBe(second.store.trades.length);
    });

    it('reads only the month the calendar settles on, and keeps the months it read', async () => {
        const { store, deriv } = storeWith([row(at(2026, 11, 2), 5, 9.75), row(at(2026, 8, 2), 5, 0)]);
        store.open('VRTC1', 'USD');
        await settle();
        expect(deriv.requests).toHaveLength(1);
        store.shiftMonth(-1);
        store.shiftMonth(-1);
        store.shiftMonth(-1);
        expect(store.is_loading).toBe(true);
        await settle();
        // Only September was asked for, not November or October on the way.
        expect(deriv.requests).toHaveLength(2);
        expect(new Date(Number(deriv.requests[1].date_from) * 1000)).toEqual(new Date(2026, 8, 1));
        expect(store.month_stats.trades).toBe(1);
        store.goToToday();
        await settle();
        expect(store.month_stats.net).toBe(4.75);
        expect(deriv.requests).toHaveLength(3); // December came from memory, with a check for new trades
        expect(Number(deriv.requests[2].date_from)).toBeGreaterThan(at(2026, 11, 1, 0));
    });

    it('adds trades that close later without reading the month again', async () => {
        const today = new Date(2026, 11, 18, 10);
        const { store, deriv } = storeWith([row(at(2026, 11, 18, 9), 10, 19.5)], { today });
        store.open('VRTC1', 'USD');
        await settle();
        deriv.rows.push(row(at(2026, 11, 18, 9, 55), 10, 0, { sell_time: at(2026, 11, 18, 9, 56) }));
        store.onTradesClosed();
        await settle();
        const check = deriv.requests[deriv.requests.length - 1];
        expect(Number(check.date_from)).toBe(Math.floor(today.getTime() / 1000) - 3600);
        expect(store.selected_trades).toHaveLength(2);
        expect(store.month_stats.net).toBe(-0.5);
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
        await settle();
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
