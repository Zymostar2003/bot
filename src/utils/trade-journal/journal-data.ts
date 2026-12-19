// The trade journal's data: closed trades from Deriv's profit table, grouped by the local day they were bought on,
// laid out as a month calendar (weeks start on Monday) with day, week and month statistics.

/** One row of Deriv's `profit_table` response (only the fields the journal reads). */
export type TProfitTableRow = {
    buy_price?: number | string;
    contract_id?: number | string | null;
    contract_type?: string;
    longcode?: string;
    payout?: number | string | null;
    purchase_time?: number | string;
    sell_price?: number | string;
    sell_time?: number | string | null;
    shortcode?: string;
    transaction_id?: number | string;
    underlying_symbol?: string;
};

export type TJournalTrade = {
    /** The contract id (or the buy transaction id when the contract id is missing). */
    id: string;
    contract_type: string;
    symbol: string;
    /** The predicted digit of a digit contract (Over 4, Matches 7…). */
    barrier?: string;
    /** When it was bought and sold (epoch seconds). */
    buy_time: number;
    sell_time: number | null;
    stake: number;
    sell_price: number;
    payout: number | null;
    profit: number;
    longcode: string;
};

export type TJournalStats = {
    trades: number;
    wins: number;
    losses: number;
    /** Sum of profits and losses. */
    net: number;
    gross_profit: number;
    /** Sum of the losses, as a positive number. */
    gross_loss: number;
    stake: number;
    /** Share of trades that made a profit (0 to 1); null with no trades. */
    win_rate: number | null;
    /** Gross profit over gross loss; null when nothing was lost (or nothing traded). */
    profit_factor: number | null;
    avg_win: number | null;
    /** Average loss, as a positive number. */
    avg_loss: number | null;
    largest_win: number | null;
    /** Largest loss, as a positive number. */
    largest_loss: number | null;
};

export type TCalendarDay = {
    /** Local date, YYYY-MM-DD. */
    key: string;
    date: Date;
    in_month: boolean;
};

const toNumber = (value: unknown) => (value === null || value === undefined || value === '' ? NaN : Number(value));
// Profit to 8 decimals: sell - buy of two 2-decimal prices carries float noise (19.54 - 10 = 9.539999999999999).
const round8 = (value: number) => Math.round(value * 1e8) / 1e8;

/** The market of a contract from its shortcode (CALL_R_100_19.54_…, DIGITOVER_1HZ100V_…), when the row has none. */
export const symbolFromShortcode = (shortcode = '') => {
    const parts = shortcode.split('_');
    if (parts.length < 2) return '';
    // R_10 … R_100 (and the old OTC_ indices) are the only market codes with an underscore.
    return ['R', 'OTC'].includes(parts[1]) && parts[2] ? `${parts[1]}_${parts[2]}` : parts[1];
};

/** The predicted digit of a digit contract (DIGITOVER_R_100_18.95_1700000000_5T_4_0 → 4). */
export const digitBarrier = (contract_type: string, shortcode = '', longcode = '') => {
    if (!/^DIGIT(OVER|UNDER|MATCH|DIFF)$/.test(contract_type)) return undefined;
    const parts = shortcode.split('_');
    const from_shortcode = parts[parts.length - 2];
    if (/^\d$/.test(from_shortcode ?? '')) return from_shortcode;
    return /(?:than|is not|is) (\d)\b/.exec(longcode)?.[1];
};

/** A profit-table row as a journal trade; null for a row without a buy time or prices. */
export const toJournalTrade = (row: TProfitTableRow): TJournalTrade | null => {
    const buy_time = toNumber(row.purchase_time);
    const stake = toNumber(row.buy_price);
    const sell_price = toNumber(row.sell_price);
    if (!(buy_time > 0) || !Number.isFinite(stake) || !Number.isFinite(sell_price)) return null;
    const shortcode = row.shortcode ?? '';
    const contract_type = row.contract_type || shortcode.split('_')[0] || '';
    const sell_time = toNumber(row.sell_time);
    const payout = toNumber(row.payout);
    const id = row.contract_id ?? row.transaction_id;
    return {
        id: id === null || id === undefined ? `${buy_time}-${stake}-${sell_price}` : String(id),
        contract_type,
        symbol: row.underlying_symbol || symbolFromShortcode(shortcode),
        barrier: digitBarrier(contract_type, shortcode, row.longcode),
        buy_time,
        sell_time: sell_time > 0 ? sell_time : null,
        stake,
        sell_price,
        payout: Number.isFinite(payout) ? payout : null,
        profit: round8(sell_price - stake),
        longcode: row.longcode ?? '',
    };
};

/** The trades of a profit table, oldest first, each contract once (pages can overlap when new trades close). */
export const toJournalTrades = (rows: TProfitTableRow[]): TJournalTrade[] => {
    const by_id = new Map<string, TJournalTrade>();
    rows.forEach(row => {
        const trade = toJournalTrade(row);
        if (trade) by_id.set(trade.id, trade);
    });
    return [...by_id.values()].sort((a, b) => a.buy_time - b.buy_time || a.id.localeCompare(b.id));
};

const pad = (n: number) => String(n).padStart(2, '0');

/** The local date of a Date, YYYY-MM-DD. */
export const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The local day (YYYY-MM-DD) an epoch (seconds) falls on. */
export const dayKey = (epoch: number) => dateKey(new Date(epoch * 1000));

/** The Date (local midnight) of a YYYY-MM-DD key. */
export const keyDate = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
};

/**
 * The weeks of a month's calendar (Monday first), from the Monday on or before the 1st to the Sunday on or after
 * the last day: 4 to 6 rows of 7 days. `month` is 0-based, as in Date.
 */
export const monthGrid = (year: number, month: number): TCalendarDay[][] => {
    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const days_in_month = new Date(year, month + 1, 0).getDate();
    const weeks = Math.ceil((offset + days_in_month) / 7);
    return Array.from({ length: weeks }, (_, w) =>
        Array.from({ length: 7 }, (__, d) => {
            const date = new Date(year, month, 1 - offset + w * 7 + d);
            return { key: dateKey(date), date, in_month: date.getMonth() === month };
        })
    );
};

/** The epochs (seconds) a calendar spans: its first day's midnight to its last day's end. */
export const gridRange = (grid: TCalendarDay[][]) => {
    const first = grid[0][0].date;
    const last = grid[grid.length - 1][6].date;
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
    return { from: Math.floor(first.getTime() / 1000), to: Math.floor(end.getTime() / 1000) - 1 };
};

export const summarize = (trades: TJournalTrade[]): TJournalStats => {
    const wins = trades.filter(t => t.profit > 0);
    const losses = trades.filter(t => t.profit < 0);
    const gross_profit = round8(wins.reduce((sum, t) => sum + t.profit, 0));
    const gross_loss = round8(-losses.reduce((sum, t) => sum + t.profit, 0));
    return {
        trades: trades.length,
        wins: wins.length,
        losses: losses.length,
        net: round8(gross_profit - gross_loss),
        gross_profit,
        gross_loss,
        stake: round8(trades.reduce((sum, t) => sum + t.stake, 0)),
        win_rate: trades.length ? wins.length / trades.length : null,
        profit_factor: gross_loss > 0 ? gross_profit / gross_loss : null,
        avg_win: wins.length ? gross_profit / wins.length : null,
        avg_loss: losses.length ? gross_loss / losses.length : null,
        largest_win: wins.length ? Math.max(...wins.map(t => t.profit)) : null,
        largest_loss: losses.length ? Math.max(...losses.map(t => -t.profit)) : null,
    };
};

/** The trades of each local day (by when they were bought), oldest first. */
export const groupByDay = (trades: TJournalTrade[]) => {
    const days = new Map<string, TJournalTrade[]>();
    trades.forEach(trade => {
        const key = dayKey(trade.buy_time);
        const list = days.get(key);
        if (list) list.push(trade);
        else days.set(key, [trade]);
    });
    return days;
};

export type TDayResult = { key: string; net: number; trades: number };

export type TMonthStats = TJournalStats & {
    /** Days with at least one trade, and how many of them ended up or down. */
    trading_days: number;
    green_days: number;
    red_days: number;
    best_day: TDayResult | null;
    worst_day: TDayResult | null;
};

/** A month's statistics, from the trades bought in it (`month` is 0-based). */
export const monthStats = (trades: TJournalTrade[], year: number, month: number): TMonthStats => {
    const in_month = trades.filter(t => {
        const date = new Date(t.buy_time * 1000);
        return date.getFullYear() === year && date.getMonth() === month;
    });
    const days = [...groupByDay(in_month).entries()].map(([key, list]) => ({
        key,
        net: summarize(list).net,
        trades: list.length,
    }));
    const by_net = [...days].sort((a, b) => b.net - a.net);
    return {
        ...summarize(in_month),
        trading_days: days.length,
        green_days: days.filter(d => d.net > 0).length,
        red_days: days.filter(d => d.net < 0).length,
        best_day: by_net[0] && by_net[0].net > 0 ? by_net[0] : null,
        worst_day: by_net.length && by_net[by_net.length - 1].net < 0 ? by_net[by_net.length - 1] : null,
    };
};

/** Running profit after each trade of a day, in the order they were bought (for its equity curve). */
export const equityCurve = (trades: TJournalTrade[]) => {
    let total = 0;
    return trades.map(t => {
        total = round8(total + t.profit);
        return total;
    });
};
