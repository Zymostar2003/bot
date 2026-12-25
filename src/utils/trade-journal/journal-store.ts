import { makeAutoObservable, observable, runInAction } from 'mobx';
import {
    dateKey,
    groupByDay,
    keyDate,
    monthGrid,
    monthStats,
    summarize,
    TJournalTrade,
    toJournalTrades,
    TProfitTableRow,
} from './journal-data';

// The trade journal: a month calendar of the account's closed trades (Deriv's profit table) with the trader's own
// notes, tags and rating for each day and a note for each trade, kept in this browser for each account.
//
// Reading the profit table: Deriv refuses large offsets ("offset is too big, adjust the date_from or date_to
// instead") and limits how often it is asked. So trades are read newest first, every page with offset 0 and a
// date_to where the page before ended; what arrives is shown at once, a month (or a day) is read in batches of
// pages ("Load more" reads the next), and when Deriv says it was asked too often the journal waits and carries on.
// One more request finds the month's oldest trade, so the days before it show as empty at once rather than after
// every later trade has been read. What was read is kept in this browser (when a cache is given), so opening the
// journal again shows it at once and asks Deriv only for what closed since.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TSend = (request: Record<string, unknown>) => Promise<any>;

/** Trades asked for per profit-table request (Deriv's maximum). */
export const PAGE_SIZE = 500;
/** Pages read for a month or a day before stopping to ask ("Load more"): 50,000 trades, so even a very busy month is
 * read to its first day by itself. */
export const BATCH_PAGES = 100;
/** Seconds waited each time Deriv answers that the profit table was asked for too often, before giving up. */
const RATE_LIMIT_WAITS = [15, 30, 45, 60, 60];
/** Seconds waited each time the connection drops while reading (Wi-Fi off and on), before giving up: the account
 * connection comes back by itself, and the reading carries on from the page it was on. */
const RECONNECT_WAITS = [3, 5, 10, 15, 20];
/** The account connection is not up (yet): thrown by the journal's connect() after waiting for it. */
export const NOT_CONNECTED = 'NotConnected';
/** Past the end of a month or day, how long trades bought in it are still looked for (the profit table may go by
 * sell time). */
const SELL_MARGIN = 3600;
/** How long before the last check new trades are looked for: contracts bought before it that closed since. */
const RECENT_MARGIN = 3600;

/** How long after a read or a check its month is saved in this browser (saved at once when the journal closes). */
const SAVE_DELAY_MS = 20000;
/** Bumped when what is saved changes meaning, so older saves are read from Deriv again. */
const CACHE_VERSION = 1;

const toNumber = (value: unknown) => Number(value) || 0;

const errorOf = (error: unknown) => (error as { error?: { code?: string; message?: string } })?.error ?? {};

const isRateLimited = (error: unknown) => {
    const { code = '', message = '' } = errorOf(error);
    return code === 'RateLimit' || /rate limit/i.test(message);
};

/** The request failed because the connection dropped, or there was none: worth trying again once it is back. */
const isDisconnected = (error: unknown) => ['DisconnectError', NOT_CONNECTED].includes(errorOf(error).code ?? '');

const errorMessage = (error: unknown) =>
    errorOf(error).message || (error instanceof Error ? error.message : '') || 'Could not load your trades.';

/**
 * Where a full page (newest first) ends: the time the next page reads up to. Whether the profit table orders (and
 * so filters) by buy or by sell time is read off the page: by sell time, the last sell time is safe either way (a
 * contract is sold after it is bought). Null when the page is in neither order.
 */
export const pageCursor = (rows: TProfitTableRow[]): number | null => {
    const ordered = (field: 'purchase_time' | 'sell_time') =>
        rows.every((row, i) => i === 0 || toNumber(row[field]) <= toNumber(rows[i - 1][field]));
    const last = rows[rows.length - 1];
    if (!last) return null;
    if (ordered('sell_time') && toNumber(last.sell_time)) return toNumber(last.sell_time);
    if (ordered('purchase_time') && toNumber(last.purchase_time)) return toNumber(last.purchase_time);
    return null;
};

type TPage = {
    rows: TProfitTableRow[];
    /** Nothing older is left in the window. */
    complete: boolean;
    /** The next page's date_to; null when complete, or when the page can't say where to go on from. */
    next_to: number | null;
};

/** One page of closed trades between `from` and `to` (epoch seconds), newest first. */
export const fetchPage = async (send: TSend, from: number, to: number, page_size = PAGE_SIZE): Promise<TPage> => {
    const response = await send({
        profit_table: 1,
        description: 1,
        date_from: String(from),
        date_to: String(to),
        limit: page_size,
        sort: 'DESC',
    });
    if (response?.error) throw response;
    const rows: TProfitTableRow[] = response?.profit_table?.transactions ?? [];
    if (rows.length < page_size) return { rows, complete: true, next_to: null };
    const cursor = pageCursor(rows);
    if (cursor !== null && cursor < from) return { rows, complete: true, next_to: null };
    // One second on, so trades in the page's last second are asked again (and merged) rather than missed.
    return { rows, complete: false, next_to: cursor === null ? null : cursor + 1 };
};

/** The window's oldest closed trade (one row, oldest first), or null when it has none. */
export const fetchOldest = async (send: TSend, from: number, to: number): Promise<TProfitTableRow | null> => {
    const response = await send({
        profit_table: 1,
        date_from: String(from),
        date_to: String(to),
        limit: 1,
        sort: 'ASC',
    });
    if (response?.error) throw response;
    return response?.profit_table?.transactions?.[0] ?? null;
};

/**
 * No trade of a month was bought before this time, read off its oldest trade: by buy time none was bought before
 * that trade; by sell time none was sold before its sale, so none was bought more than SELL_MARGIN before that (a
 * contract's longest run, as for the window's end). Null when there is nothing to show as empty, or when the row
 * can't be trusted: it is no older than the month's newest page, so Deriv did not send it oldest first.
 */
export const quietBound = (oldest: TProfitTableRow | null, newest: TProfitTableRow[], from: number): number | null => {
    const buy = toNumber(oldest?.purchase_time);
    if (!oldest || !buy || !newest.length) return null;
    const sell = toNumber(oldest.sell_time) || buy;
    const newest_buy = Math.min(...newest.map(row => toNumber(row.purchase_time)));
    const newest_sell = Math.min(...newest.map(row => toNumber(row.sell_time) || toNumber(row.purchase_time)));
    if (buy >= newest_buy || sell >= newest_sell) return null;
    const bound = Math.min(buy, sell - SELL_MARGIN);
    return bound > from ? bound : null;
};

/** The tags a day can be marked with (their labels are translated where they are shown). */
export const JOURNAL_TAGS = [
    'followed_plan',
    'broke_rules',
    'patient',
    'fomo',
    'revenge',
    'overtraded',
    'good_risk',
    'news',
] as const;
export type TJournalTag = (typeof JOURNAL_TAGS)[number];

type TDayJournal = { note: string; tags: TJournalTag[]; rating: number };
type TAccountJournal = { days: Record<string, TDayJournal>; trades: Record<string, string> };

export const NOTES_KEY = 'trade_journal_v1';
const EMPTY_DAY: TDayJournal = { note: '', tags: [], rating: 0 };

const readAll = (): Record<string, TAccountJournal> => {
    try {
        const parsed = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

export const loadNotes = (account_id: string): TAccountJournal => {
    const saved = readAll()[account_id];
    return { days: { ...(saved?.days ?? {}) }, trades: { ...(saved?.trades ?? {}) } };
};

const saveNotes = (account_id: string, journal: TAccountJournal) => {
    try {
        const all = readAll();
        all[account_id] = journal;
        localStorage.setItem(NOTES_KEY, JSON.stringify(all));
        return true;
    } catch {
        return false;
    }
};

export const hasDayJournal = (day?: TDayJournal) =>
    !!day && (!!day.note.trim() || day.tags.length > 0 || day.rating > 0);

/** A month or a day of trades, read from the profit table newest first. Times are epoch seconds. */
type TSpan = {
    /** The window asked for. */
    from: number;
    to: number;
    /** Trades bought in here belong to the month or day. */
    keep_from: number;
    keep_to: number;
    /** What has been read of them, oldest first. */
    trades: TJournalTrade[];
    /** Every trade bought from this time on has been read (`from` once complete). */
    covered_from: number;
    /** The next page's date_to; null once complete, or when the profit table can't be read further back. */
    next_to: number | null;
    complete: boolean;
    pages: number;
    /** Pages to read before stopping ("Load more" adds a batch). */
    max_pages: number;
    /** When its newest trades were read. */
    checked_at: number;
};

/** How much of a day has been read: all of it, some (its newest trades), none yet, or being read now. */
type TDayStatus = 'loaded' | 'partial' | 'loading' | 'not_loaded';
type TDayView = { trades: TJournalTrade[]; status: TDayStatus };

const newSpan = (from: number, to: number, keep_from = from, keep_to = to, max_pages = BATCH_PAGES): TSpan => ({
    from,
    to,
    keep_from,
    keep_to,
    trades: [],
    covered_from: to + 1,
    next_to: to,
    complete: false,
    pages: 0,
    max_pages,
    checked_at: 0,
});

const mergeTrades = (a: TJournalTrade[], b: TJournalTrade[]) => {
    if (!b.length) return a;
    const by_id = new Map(a.map(trade => [trade.id, trade]));
    b.forEach(trade => by_id.set(trade.id, trade));
    return [...by_id.values()].sort((x, y) => x.buy_time - y.buy_time || x.id.localeCompare(y.id));
};

/** A span with one more page read. */
const addPage = (span: TSpan, page: TPage, read_at: number): TSpan => {
    const fresh = toJournalTrades(page.rows).filter(t => t.buy_time >= span.keep_from && t.buy_time <= span.keep_to);
    // A page that doesn't move the window back (500 trades in its last second) can't be read past.
    const stuck = !page.complete && (page.next_to === null || span.next_to === null || page.next_to >= span.next_to);
    return {
        ...span,
        trades: mergeTrades(span.trades, fresh),
        pages: span.pages + 1,
        complete: page.complete,
        next_to: page.complete || stuck ? null : page.next_to,
        covered_from: page.complete ? span.from : Math.min(span.covered_from, page.next_to ?? span.covered_from),
        checked_at: span.checked_at || read_at,
    };
};

// Grouping a month of trades by day, once per version of the list.
const day_groups = new WeakMap<TJournalTrade[], Map<string, TJournalTrade[]>>();
const groupedByDay = (trades: TJournalTrade[]) => {
    let groups = day_groups.get(trades);
    if (!groups) {
        groups = groupByDay(trades);
        day_groups.set(trades, groups);
    }
    return groups;
};

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** A day's first and last second, local time. */
const dayRange = (key: string) => {
    const date = keyDate(key);
    return {
        start: seconds(date),
        end: seconds(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)) - 1,
    };
};

type TJournalOptions = {
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
    /** How long the calendar stays on a month before it is read, so paging past months doesn't ask for each. */
    load_delay_ms?: number;
    /** The least time between checks for new trades as trades close. */
    refresh_gap_ms?: number;
    /** Pages read for a month or a day before stopping to ask ("Load more"). */
    batch_pages?: number;
    /** Where months read are kept between visits; none by default. */
    cache?: TJournalCache | null;
    /** How long after a read its month is saved (at once when the journal closes). */
    save_delay_ms?: number;
};

/** A key-value store that keeps what it is given between visits (this browser's IndexedDB, through localForage). */
export type TJournalCache = {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<unknown>;
};

/** What is kept of a month: the read itself, and since when the month is known to have no trades. */
type TSavedMonth = { version: number; span: TSpan; quiet_to?: number };

const cacheKey = (month_key: string, from: number) => `trade_journal_month|${month_key}|${from}`;

/** A saved month, when it is one of this version for the same window (a month starts elsewhere in another time zone). */
const savedMonth = (value: unknown, from: number, to: number): TSavedMonth | null => {
    const saved = value as Partial<TSavedMonth> | null;
    const span = saved?.span;
    if (saved?.version !== CACHE_VERSION || !span || span.from !== from || span.to !== to) return null;
    if (!Array.isArray(span.trades) || !(span.pages > 0) || !(span.checked_at > 0)) return null;
    return saved as TSavedMonth;
};

export class TradeJournalStore {
    is_open = false;
    year: number;
    month: number;
    selected_day: string;
    account_id = '';
    currency = '';
    error = '';
    error_code = '';
    notes: TAccountJournal = { days: {}, trades: {} };
    /** False when the browser refused to save (storage full or blocked). */
    is_saved = true;
    /** While the journal waits (Deriv asked it to slow down, or the connection dropped): when it carries on, in ms. */
    wait_until = 0;
    /** Why it waits: Deriv's rate limit, or the connection coming back. */
    wait_reason: 'rate_limit' | 'connection' | '' = '';
    /** The month whose reading waits for the calendar to settle on it. */
    scheduled = '';
    private months = observable.map<string, TSpan>(undefined, { deep: false });
    private days = observable.map<string, TSpan>(undefined, { deep: false });
    private reading = observable.set<string>();
    /** Per month: no trade of it was bought before this time (from its oldest trade), so earlier days are empty. */
    private quiet = observable.map<string, number>();
    /** Months already looked up in the cache. */
    private recalled = new Set<string>();
    private save_timers = new Map<string, ReturnType<typeof setTimeout>>();
    private retry_day = '';
    private recheck = false;
    private last_check = 0;
    private load_timer?: ReturnType<typeof setTimeout>;
    private refresh_timer?: ReturnType<typeof setTimeout>;
    private now: () => Date;
    private sleep: (ms: number) => Promise<void>;
    private load_delay_ms: number;
    private refresh_gap_ms: number;
    private batch_pages: number;
    private cache: TJournalCache | null;
    private save_delay_ms: number;

    constructor(
        private connect: () => Promise<TSend>,
        {
            now = () => new Date(),
            sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
            load_delay_ms = 350,
            refresh_gap_ms = 15000,
            batch_pages = BATCH_PAGES,
            cache = null,
            save_delay_ms = SAVE_DELAY_MS,
        }: TJournalOptions = {}
    ) {
        this.now = now;
        this.sleep = sleep;
        this.load_delay_ms = load_delay_ms;
        this.refresh_gap_ms = refresh_gap_ms;
        this.batch_pages = batch_pages;
        this.cache = cache;
        this.save_delay_ms = save_delay_ms;
        const today = now();
        this.year = today.getFullYear();
        this.month = today.getMonth();
        this.selected_day = dateKey(today);
        makeAutoObservable<
            TradeJournalStore,
            | 'connect'
            | 'now'
            | 'sleep'
            | 'months'
            | 'days'
            | 'reading'
            | 'recheck'
            | 'last_check'
            | 'load_timer'
            | 'refresh_timer'
            | 'load_delay_ms'
            | 'refresh_gap_ms'
            | 'quiet'
            | 'recalled'
            | 'save_timers'
            | 'batch_pages'
            | 'cache'
            | 'save_delay_ms'
        >(this, {
            connect: false,
            now: false,
            sleep: false,
            months: false,
            days: false,
            reading: false,
            recheck: false,
            last_check: false,
            load_timer: false,
            refresh_timer: false,
            load_delay_ms: false,
            refresh_gap_ms: false,
            quiet: false,
            recalled: false,
            save_timers: false,
            batch_pages: false,
            cache: false,
            save_delay_ms: false,
        });
        // A phone may close the app once it is in the background: keep what was read.
        if (cache && typeof document !== 'undefined')
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') this.flush();
            });
    }

    private key(suffix: string) {
        return `${this.account_id}|${suffix}`;
    }

    get month_key() {
        return this.key(`${this.year}-${this.month}`);
    }

    private monthKeyOf(day: string) {
        const date = keyDate(day);
        return this.key(`${date.getFullYear()}-${date.getMonth()}`);
    }

    get grid() {
        return monthGrid(this.year, this.month);
    }

    /** The month on the calendar, as read so far. */
    get entry() {
        return this.months.get(this.month_key);
    }

    get today_key() {
        return dateKey(this.now());
    }

    /** A day's trades, from its month while that has been read back far enough, else from the day's own read. */
    day(key: string): TDayView {
        const { start, end } = dayRange(key);
        const month_key = this.monthKeyOf(key);
        const month = this.months.get(month_key);
        const from_month = () => (month ? (groupedByDay(month.trades).get(key) ?? []) : []);
        const quiet_to = this.quiet.get(month_key) ?? 0;
        if (month && (month.complete || start >= month.covered_from || end < quiet_to))
            return { trades: from_month(), status: 'loaded' };
        const own = this.days.get(this.key(key));
        if (own?.complete) return { trades: own.trades, status: 'loaded' };
        const partly_from_month = !!month && end >= month.covered_from;
        const trades = own?.pages ? own.trades : partly_from_month ? from_month() : [];
        const busy = this.reading.has(this.key(key)) || this.reading.has(month_key) || this.scheduled === month_key;
        if (busy) return { trades, status: 'loading' };
        return { trades, status: own?.pages || partly_from_month ? 'partial' : 'not_loaded' };
    }

    /** Every day on the calendar. */
    get days_view() {
        const view = new Map<string, TDayView>();
        this.grid.flat().forEach(day => view.set(day.key, this.day(day.key)));
        return view;
    }

    get by_day() {
        const map = new Map<string, TJournalTrade[]>();
        this.days_view.forEach((view, key) => {
            if (view.trades.length) map.set(key, view.trades);
        });
        return map;
    }

    /** The month's trades read so far. */
    get trades() {
        return this.grid
            .flat()
            .filter(day => day.in_month)
            .flatMap(day => this.days_view.get(day.key)?.trades ?? []);
    }

    get month_stats() {
        return monthStats(this.trades, this.year, this.month);
    }

    /** The month's days up to today that haven't been read in full. */
    get unread_days() {
        const today = this.today_key;
        return this.grid
            .flat()
            .filter(day => day.in_month && day.key <= today && this.days_view.get(day.key)?.status !== 'loaded').length;
    }

    get is_month_loading() {
        return this.reading.has(this.month_key) || this.scheduled === this.month_key;
    }

    /** The month stopped at a batch of pages and can read on. */
    get can_load_more() {
        const span = this.entry;
        return !!span && !span.complete && span.next_to !== null && !this.is_month_loading;
    }

    /** The largest daily result on the calendar, either way: the scale for the days' colour. */
    get max_abs_day() {
        let max = 0;
        this.by_day.forEach(list => {
            max = Math.max(max, Math.abs(summarize(list).net));
        });
        return max;
    }

    get selected() {
        return this.day(this.selected_day);
    }

    get selected_trades() {
        return this.selected.trades;
    }

    /** The selected day stopped at a batch of pages and can read on. */
    get selected_can_load_more() {
        const own = this.days.get(this.key(this.selected_day));
        return this.selected.status === 'partial' && !!own && !own.complete && own.next_to !== null && own.pages > 0;
    }

    get selected_journal(): TDayJournal {
        return this.notes.days[this.selected_day] ?? EMPTY_DAY;
    }

    get is_loading() {
        return this.reading.size > 0 || !!this.scheduled;
    }

    open = (account_id: string, currency: string) => {
        this.is_open = true;
        this.setAccount(account_id, currency);
        this.load();
    };

    close = () => {
        this.is_open = false;
        clearTimeout(this.load_timer);
        clearTimeout(this.refresh_timer);
        this.scheduled = '';
        this.flush();
    };

    setAccount = (account_id: string, currency: string) => {
        this.currency = currency;
        if (account_id === this.account_id) return;
        this.account_id = account_id;
        this.notes = account_id ? loadNotes(account_id) : { days: {}, trades: {} };
        this.clearError();
    };

    private clearError() {
        this.error = '';
        this.error_code = '';
        this.retry_day = '';
    }

    private setError(error: unknown, day = '') {
        this.error = errorMessage(error);
        this.error_code = isRateLimited(error) ? 'RateLimit' : errorOf(error).code || '';
        this.retry_day = day;
    }

    private moveTo(date: Date) {
        this.year = date.getFullYear();
        this.month = date.getMonth();
        this.clearError();
    }

    shiftMonth = (delta: number) => {
        const date = new Date(this.year, this.month + delta, 1);
        this.moveTo(date);
        const today = this.now();
        // The 1st of the month, or today when moving back to this month.
        const current = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
        this.selected_day = current ? dateKey(today) : dateKey(date);
        this.scheduleLoad();
    };

    goToToday = () => {
        const today = this.now();
        this.moveTo(today);
        this.selected_day = dateKey(today);
        this.load();
    };

    /** Selects a day; one of the next or previous month (greyed on the calendar) moves the calendar there. */
    selectDay = (key: string) => {
        const date = keyDate(key);
        const moved = date.getFullYear() !== this.year || date.getMonth() !== this.month;
        if (moved) this.moveTo(date);
        this.selected_day = key;
        if (moved) this.load();
        else this.ensureDay(key);
    };

    private scheduleLoad() {
        clearTimeout(this.load_timer);
        this.scheduled = this.month_key;
        this.load_timer = setTimeout(() => this.load(), this.load_delay_ms);
    }

    private isCurrent(span: TSpan) {
        const now = seconds(this.now());
        return now >= span.from && now <= span.to;
    }

    /**
     * Reads the month on the calendar: from the newest trades back, the rest of it when an earlier read stopped part
     * way, and only what closed since the last check once it has been read (the current month).
     */
    load = (): Promise<void> => {
        clearTimeout(this.load_timer);
        this.scheduled = '';
        if (!this.account_id || !this.is_open) return Promise.resolve();
        const key = this.month_key;
        const span = this.months.get(key);
        if (!span) {
            const start = seconds(new Date(this.year, this.month, 1));
            const end = seconds(new Date(this.year, this.month + 1, 1)) - 1;
            if (this.cache && !this.recalled.has(key)) return this.recall(key, start, end + SELL_MARGIN);
            this.months.set(key, newSpan(start, end + SELL_MARGIN, start, end, this.batch_pages));
            return this.read(key);
        }
        if (span.next_to !== null && span.pages < span.max_pages) return this.read(key);
        if (this.isCurrent(span) && Date.now() - this.last_check >= this.refresh_gap_ms) return this.checkNew();
        this.ensureDay(this.selected_day);
        return Promise.resolve();
    };

    /** Reads the next batch of the month ("Load more"). */
    loadMore = () => {
        const span = this.entry;
        if (!span || span.next_to === null) return Promise.resolve();
        this.months.set(this.month_key, { ...span, max_pages: span.pages + this.batch_pages });
        return this.load();
    };

    /** Reads one day (one the month's read hasn't reached yet). */
    loadDay = (key: string): Promise<void> => {
        if (!this.account_id || !this.is_open) return Promise.resolve();
        const span_key = this.key(key);
        let span = this.days.get(span_key);
        if (!span) {
            const { start, end } = dayRange(key);
            span = newSpan(start, end + SELL_MARGIN, start, end, this.batch_pages);
            this.days.set(span_key, span);
        }
        if (span.next_to === null || span.pages >= span.max_pages) return Promise.resolve();
        return this.read(span_key, key);
    };

    /** Reads the next batch of the selected day. */
    loadMoreDay = () => {
        const span_key = this.key(this.selected_day);
        const span = this.days.get(span_key);
        if (!span || span.next_to === null) return Promise.resolve();
        this.days.set(span_key, { ...span, max_pages: span.pages + this.batch_pages });
        return this.loadDay(this.selected_day);
    };

    /** Reads the selected day when the month's read didn't reach it. */
    private ensureDay(key: string) {
        if (!this.is_open || key > this.today_key) return;
        const { status } = this.day(key);
        if (status !== 'not_loaded' && status !== 'partial') return;
        const own = this.days.get(this.key(key));
        if (own && (own.next_to === null || own.pages >= own.max_pages)) return;
        this.loadDay(key);
    }

    /** The Refresh button: new trades of the current month, or another month read again. */
    refresh = () => {
        this.clearError();
        const key = this.month_key;
        const span = this.months.get(key);
        if (!span || this.reading.has(key)) return this.load();
        if (this.isCurrent(span)) {
            if (span.next_to !== null && span.pages < span.max_pages) {
                this.recheck = true;
                return this.load();
            }
            return this.checkNew();
        }
        this.months.delete(key);
        this.quiet.delete(key);
        const prefix = this.key(`${this.year}-${String(this.month + 1).padStart(2, '0')}-`);
        [...this.days.keys()].filter(day => day.startsWith(prefix)).forEach(day => this.days.delete(day));
        return this.load();
    };

    /** After trades close: checks for them, at most once per refresh gap. */
    onTradesClosed = () => {
        if (!this.is_open) return;
        clearTimeout(this.refresh_timer);
        const wait = this.last_check + this.refresh_gap_ms - Date.now();
        if (wait <= 0) this.checkNew();
        else this.refresh_timer = setTimeout(() => this.checkNew(), wait);
    };

    /** Tries again what failed. */
    retry = () => {
        const day = this.retry_day;
        this.clearError();
        return day ? this.loadDay(day) : this.load();
    };

    /**
     * Reads pages of a span until it is complete, a batch is read, or it is no longer wanted. `afterFirstPage` runs once
     * the span's first page is in, when there is more to read.
     */
    private async readPages(
        start: TSpan,
        wanted: () => boolean,
        onPage: (span: TSpan) => boolean,
        afterFirstPage?: (send: TSend, rows: TProfitTableRow[]) => Promise<void>
    ) {
        let send: TSend | null = null;
        let span = start;
        let waits = 0;
        let drops = 0;
        while (span.next_to !== null && span.pages < span.max_pages && wanted()) {
            const read_at = seconds(this.now());
            let page: TPage;
            let sender: TSend;
            try {
                sender = send ?? (await this.connect());
                send = sender;
                page = await fetchPage(sender, span.from, span.next_to);
            } catch (error) {
                if (isDisconnected(error) && drops < RECONNECT_WAITS.length) {
                    // The next try waits for the account connection again (it signs in anew after a drop).
                    send = null;
                    await this.pause(RECONNECT_WAITS[drops++], 'connection');
                    continue;
                }
                if (!isRateLimited(error) || waits >= RATE_LIMIT_WAITS.length) throw error;
                await this.pause(RATE_LIMIT_WAITS[waits++], 'rate_limit');
                continue;
            }
            waits = 0;
            drops = 0;
            span = addPage(span, page, read_at);
            if (!onPage(span)) break;
            if (afterFirstPage && span.pages === 1 && !span.complete && wanted())
                await afterFirstPage(sender, page.rows);
        }
        return span;
    }

    /**
     * Finds the month's oldest trade, so the days before it show as empty at once. Only to show them sooner: when
     * Deriv refuses, the read fills them in when it gets there.
     */
    private async findQuiet(key: string, send: TSend, span: TSpan, newest: TProfitTableRow[]) {
        if (this.quiet.has(key)) return;
        try {
            const bound = quietBound(await fetchOldest(send, span.from, span.to), newest, span.from);
            if (bound !== null) runInAction(() => this.quiet.set(key, bound));
        } catch {
            // Left to the read.
        }
    }

    /**
     * Shows a month kept in this browser at once: the current month then checks for what closed since, and a month
     * whose read stopped part way reads on from there. A month not kept is read from Deriv.
     */
    private async recall(key: string, from: number, to: number) {
        this.recalled.add(key);
        this.reading.add(key);
        let saved: TSavedMonth | null = null;
        try {
            saved = savedMonth(await this.cache?.get(cacheKey(key, from)), from, to);
        } catch {
            saved = null;
        }
        runInAction(() => {
            this.reading.delete(key);
            if (!saved || this.months.has(key)) return;
            this.months.set(key, { ...saved.span, max_pages: saved.span.pages + this.batch_pages });
            if (saved.quiet_to) this.quiet.set(key, saved.quiet_to);
        });
        const restored = this.months.get(key);
        if (saved && restored && this.is_open && this.month_key === key && this.isCurrent(restored)) {
            await this.checkNew();
            if (this.months.get(key)?.complete) {
                runInAction(() => this.ensureDay(this.selected_day));
                return;
            }
        }
        return this.load();
    }

    /** Saves a month in this browser a little later (the reads and checks of a busy month come often). */
    private remember(key: string) {
        if (!this.cache || this.save_timers.has(key)) return;
        this.save_timers.set(
            key,
            setTimeout(() => this.save(key), this.save_delay_ms)
        );
    }

    private save(key: string) {
        clearTimeout(this.save_timers.get(key));
        this.save_timers.delete(key);
        const span = this.months.get(key);
        if (!this.cache || !span?.pages || !span.checked_at) return Promise.resolve();
        const saved: TSavedMonth = { version: CACHE_VERSION, span, quiet_to: this.quiet.get(key) };
        return this.cache.set(cacheKey(key, span.from), saved).catch(() => undefined);
    }

    /** Saves at once the months waiting to be saved. */
    flush = () => Promise.all([...this.save_timers.keys()].map(key => this.save(key)));

    private async pause(wait: number, reason: 'rate_limit' | 'connection') {
        runInAction(() => {
            this.wait_until = Date.now() + wait * 1000;
            this.wait_reason = reason;
        });
        await this.sleep(wait * 1000);
        runInAction(() => {
            this.wait_until = 0;
            this.wait_reason = '';
        });
    }

    /** Reads a month (or, with `day`, that day) on from where it stopped, showing each page as it arrives. */
    private async read(key: string, day = '') {
        const map = day ? this.days : this.months;
        const first = map.get(key);
        if (!first || this.reading.has(key)) return;
        this.reading.add(key);
        const account = this.account_id;
        const wanted = () => this.is_open && this.account_id === account && (!!day || this.month_key === key);
        let current = first;
        const probe = day
            ? undefined
            : (send: TSend, newest: TProfitTableRow[]) => this.findQuiet(key, send, first, newest);
        try {
            await this.readPages(
                first,
                wanted,
                span => {
                    // Dropped meanwhile (Refresh on another month): stop.
                    if (map.get(key) !== current) return false;
                    // A month's first page is its newest trades: a check for new ones too.
                    if (!day && current.pages === 0) this.last_check = Date.now();
                    runInAction(() => map.set(key, span));
                    current = span;
                    return true;
                },
                probe
            );
        } catch (error) {
            runInAction(() => {
                if (wanted()) this.setError(error, day);
            });
        } finally {
            runInAction(() => this.reading.delete(key));
            if (!day) this.remember(key);
        }
        if (day || !wanted() || this.error) return;
        if (this.recheck) {
            this.recheck = false;
            await this.checkNew();
        }
        runInAction(() => this.ensureDay(this.selected_day));
    }

    /** Adds the trades that closed since the current month was last checked. */
    checkNew = async () => {
        clearTimeout(this.refresh_timer);
        const key = this.month_key;
        const span = this.months.get(key);
        if (!span || !this.is_open || !this.isCurrent(span)) return;
        if (this.reading.has(key)) {
            this.recheck = true;
            return;
        }
        this.reading.add(key);
        this.last_check = Date.now();
        const account = this.account_id;
        const wanted = () => this.is_open && this.account_id === account && this.month_key === key;
        const from = Math.max(span.from, span.checked_at - RECENT_MARGIN);
        let read_on = false;
        try {
            const recent = await this.readPages(
                newSpan(from, span.to, span.keep_from, span.keep_to, this.batch_pages),
                wanted,
                () => true
            );
            runInAction(() => {
                const latest = this.months.get(key);
                if (!latest || !wanted()) return;
                const trades = mergeTrades(latest.trades, recent.trades);
                if (recent.complete) {
                    this.months.set(key, { ...latest, trades, checked_at: recent.checked_at });
                    return;
                }
                // More closed than a batch since the last check: read the month on from the newest again.
                this.months.set(key, {
                    ...latest,
                    trades,
                    checked_at: recent.checked_at,
                    complete: false,
                    covered_from: recent.covered_from,
                    next_to: recent.next_to,
                    pages: 0,
                    max_pages: this.batch_pages,
                });
                read_on = recent.next_to !== null;
            });
        } catch (error) {
            runInAction(() => {
                if (wanted()) this.setError(error);
            });
        } finally {
            runInAction(() => this.reading.delete(key));
            this.remember(key);
        }
        if (read_on) await this.load();
    };

    private updateDay = (day: string, change: Partial<TDayJournal>) => {
        const next = { ...(this.notes.days[day] ?? EMPTY_DAY), ...change };
        const days = { ...this.notes.days };
        if (hasDayJournal(next)) days[day] = next;
        else delete days[day];
        this.notes = { ...this.notes, days };
        this.is_saved = saveNotes(this.account_id, this.notes);
    };

    setDayNote = (day: string, note: string) => this.updateDay(day, { note });

    toggleTag = (day: string, tag: TJournalTag) => {
        const tags = this.notes.days[day]?.tags ?? [];
        this.updateDay(day, { tags: tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag] });
    };

    /** 1 to 5; picking the current rating again clears it. */
    setRating = (day: string, rating: number) =>
        this.updateDay(day, { rating: this.notes.days[day]?.rating === rating ? 0 : rating });

    setTradeNote = (trade_id: string, note: string) => {
        const trades = { ...this.notes.trades };
        if (note.trim()) trades[trade_id] = note;
        else delete trades[trade_id];
        this.notes = { ...this.notes, trades };
        this.is_saved = saveNotes(this.account_id, this.notes);
    };
}
