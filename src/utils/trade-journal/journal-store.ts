import { makeAutoObservable, observable, runInAction } from 'mobx';
import {
    dateKey,
    gridRange,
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TSend = (request: Record<string, unknown>) => Promise<any>;

/** Trades asked for per profit-table request, and the most pages read for one month. */
export const PAGE_SIZE = 500;
export const MAX_PAGES = 20;
const DAY_SECONDS = 86400;

const errorMessage = (error: unknown) =>
    (error as { error?: { message?: string } })?.error?.message ||
    (error instanceof Error ? error.message : '') ||
    'Could not load your trades.';

/**
 * Every closed trade bought between `from` and `to` (epoch seconds), page by page. `complete` is false when the
 * period had more than MAX_PAGES pages (the newest ones are then missing).
 */
export const fetchClosedTrades = async (
    send: TSend,
    from: number,
    to: number,
    page_size = PAGE_SIZE,
    max_pages = MAX_PAGES
): Promise<{ rows: TProfitTableRow[]; complete: boolean }> => {
    const rows: TProfitTableRow[] = [];
    for (let page = 0; page < max_pages; page++) {
        const response = await send({
            profit_table: 1,
            description: 1,
            date_from: String(from),
            date_to: String(to),
            limit: page_size,
            offset: page * page_size,
            sort: 'ASC',
        });
        if (response?.error) throw response;
        const list: TProfitTableRow[] = response?.profit_table?.transactions ?? [];
        rows.push(...list);
        if (list.length < page_size) return { rows, complete: true };
    }
    return { rows, complete: false };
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

export type TDayJournal = { note: string; tags: TJournalTag[]; rating: number };
export type TAccountJournal = { days: Record<string, TDayJournal>; trades: Record<string, string> };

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

export const saveNotes = (account_id: string, journal: TAccountJournal) => {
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

type TMonthEntry = { trades: TJournalTrade[]; complete: boolean; loaded_at: number };

export class TradeJournalStore {
    is_open = false;
    year: number;
    month: number;
    selected_day: string;
    account_id = '';
    currency = '';
    is_loading = false;
    error = '';
    notes: TAccountJournal = { days: {}, trades: {} };
    /** False when the browser refused to save (storage full or blocked). */
    is_saved = true;
    private cache = observable.map<string, TMonthEntry>();
    private request_id = 0;

    constructor(
        private connect: () => Promise<TSend>,
        private now: () => Date = () => new Date()
    ) {
        const today = now();
        this.year = today.getFullYear();
        this.month = today.getMonth();
        this.selected_day = dateKey(today);
        makeAutoObservable<TradeJournalStore, 'connect' | 'now' | 'request_id'>(this, {
            connect: false,
            now: false,
            request_id: false,
        });
    }

    get month_key() {
        return `${this.account_id}|${this.year}-${this.month}`;
    }

    get grid() {
        return monthGrid(this.year, this.month);
    }

    get entry() {
        return this.cache.get(this.month_key);
    }

    get trades() {
        return this.entry?.trades ?? [];
    }

    get by_day() {
        return groupByDay(this.trades);
    }

    get month_stats() {
        return monthStats(this.trades, this.year, this.month);
    }

    /** The largest daily result on the calendar, either way: the scale for the days' colour. */
    get max_abs_day() {
        let max = 0;
        this.by_day.forEach(list => {
            max = Math.max(max, Math.abs(summarize(list).net));
        });
        return max;
    }

    get selected_trades() {
        return this.by_day.get(this.selected_day) ?? [];
    }

    get selected_journal(): TDayJournal {
        return this.notes.days[this.selected_day] ?? EMPTY_DAY;
    }

    get today_key() {
        return dateKey(this.now());
    }

    open = (account_id: string, currency: string) => {
        this.is_open = true;
        this.setAccount(account_id, currency);
        this.load(true);
    };

    close = () => {
        this.is_open = false;
    };

    setAccount = (account_id: string, currency: string) => {
        this.currency = currency;
        if (account_id === this.account_id) return;
        this.account_id = account_id;
        this.notes = account_id ? loadNotes(account_id) : { days: {}, trades: {} };
        this.error = '';
    };

    shiftMonth = (delta: number) => {
        const date = new Date(this.year, this.month + delta, 1);
        this.year = date.getFullYear();
        this.month = date.getMonth();
        const today = this.now();
        // The 1st of the month, or today when moving back to this month.
        const selected = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
        this.selected_day = selected ? dateKey(today) : dateKey(date);
        this.load();
    };

    goToToday = () => {
        const today = this.now();
        const moved = today.getFullYear() !== this.year || today.getMonth() !== this.month;
        this.year = today.getFullYear();
        this.month = today.getMonth();
        this.selected_day = dateKey(today);
        if (moved) this.load();
    };

    /** Selects a day; one of the next or previous month (shown greyed on the calendar) moves the calendar there. */
    selectDay = (key: string) => {
        const date = keyDate(key);
        if (date.getFullYear() !== this.year || date.getMonth() !== this.month) {
            this.year = date.getFullYear();
            this.month = date.getMonth();
            this.load();
        }
        this.selected_day = key;
    };

    /** Loads the month on the calendar (once, unless `force`: the Refresh button and opening the journal). */
    load = async (force = false) => {
        if (!this.account_id) return;
        const key = this.month_key;
        if (!force && this.cache.has(key)) return;
        const id = ++this.request_id;
        this.is_loading = true;
        this.error = '';
        const { from, to } = gridRange(this.grid);
        try {
            const send = await this.connect();
            // A day either side: the profit table's own day boundaries may not be the trader's local ones.
            const { rows, complete } = await fetchClosedTrades(send, from - DAY_SECONDS, to + DAY_SECONDS);
            const trades = toJournalTrades(rows).filter(t => t.buy_time >= from && t.buy_time <= to);
            runInAction(() => {
                this.cache.set(key, { trades, complete, loaded_at: Date.now() });
            });
        } catch (error) {
            runInAction(() => {
                if (id === this.request_id) this.error = errorMessage(error);
            });
        } finally {
            runInAction(() => {
                if (id === this.request_id) this.is_loading = false;
            });
        }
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
