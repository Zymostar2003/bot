import { MAX_TEXT, type TChatMessage, type TChatReactions } from './types';

/**
 * Trading features of the community chat. Everything is plain message text, so the database rules need no
 * change: cards and polls are recognised by how the text starts, and poll votes are the 📈 / 📉 reactions.
 */

export const POLL_PREFIX = '🗳️ Poll: ';
const WON = '🏆 Won';
const LOST = '💔 Lost';
const SEP = ' · ';

export type TTradeFields = {
    stake?: string;
    payout?: string;
    ticks?: string;
    entry?: string;
    exit?: string;
    ref?: string;
    time?: string;
};

export type TCard =
    | ({
          kind: 'trade';
          won: boolean;
          amount: string;
          currency: string;
          market: string;
          detail?: string;
      } & TTradeFields)
    | { kind: 'session'; trades: number; won: number; lost: number; rate: number; profit: string; currency: string }
    | { kind: 'poll'; question: string }
    | {
          kind: 'trades';
          count: number;
          won: number;
          lost: number;
          profit: string;
          currency: string;
          /** The latest trades listed (all of them when it equals count). */
          rows: TTradeRow[];
      };

/** One trade in a shared list: the market is a symbol (R_75) or a name, to keep the message short. */
export type TTradeRow = { profit: string; market: string; type?: string; ref?: string };

const TRADES_HEAD = /^📋 Trades · (\d+) · (\d+)W (\d+)L · ([+-]?\d+(?:\.\d+)?) ([A-Za-z]{2,6})(?: · latest \d+)?$/u;
const ROW_PROFIT = /^[+-]\d+(?:\.\d+)?$/;

const parseTrades = (text: string): TCard | null => {
    const [head, ...lines] = text.split('\n');
    const match = TRADES_HEAD.exec(head);
    if (!match) return null;
    const rows = lines
        .map(line => line.split(SEP).map(part => part.trim()))
        .filter(([profit]) => ROW_PROFIT.test(profit ?? ''))
        .map(([profit, market = '', type, ref]) => ({
            profit,
            market,
            type: type || undefined,
            ref: ref || undefined,
        }));
    return {
        kind: 'trades',
        count: Number(match[1]),
        won: Number(match[2]),
        lost: Number(match[3]),
        profit: match[4],
        currency: match[5],
        rows,
    };
};

const TRADE_HEAD = /^(🏆 Won|💔 Lost) ([+-]?\d+(?:\.\d+)?) ([A-Za-z]{2,6})$/u;
/** The receipt lines a shared trade can carry, in the order they are written. */
const FIELDS = [
    ['Stake', 'stake'],
    ['Payout', 'payout'],
    ['Ticks', 'ticks'],
    ['Entry', 'entry'],
    ['Exit', 'exit'],
    ['Time', 'time'],
    ['Ref', 'ref'],
] as const;
const SESSION = /^📊 Session · (\d+) trades · (\d+)W (\d+)L · (\d+)% · ([+-]?\d+(?:\.\d+)?) ([A-Za-z]{2,6})$/u;

const parseTrade = (text: string): TCard | null => {
    if (text.includes('\n')) return null;
    const [head, ...rest] = text.split(SEP);
    const match = TRADE_HEAD.exec(head);
    if (!match) return null;
    const card: TCard = { kind: 'trade', won: match[1] === WON, amount: match[2], currency: match[3], market: '' };
    const names: string[] = [];
    for (const part of rest) {
        const field = FIELDS.find(([label]) => part.startsWith(`${label} `));
        if (field) card[field[1]] = part.slice(field[0].length + 1).trim();
        else names.push(part.trim());
    }
    card.market = names[0] ?? '';
    card.detail = names[1] || undefined;
    return card;
};

/** A trade card, session card or poll, if the text is one. */
export const parseCard = (text: string): TCard | null => {
    if (text.startsWith(POLL_PREFIX)) {
        const question = text.slice(POLL_PREFIX.length).trim();
        return question ? { kind: 'poll', question } : null;
    }
    const trade = parseTrade(text);
    if (trade) return trade;
    const list = parseTrades(text);
    if (list) return list;
    const session = SESSION.exec(text);
    if (session) {
        return {
            kind: 'session',
            trades: Number(session[1]),
            won: Number(session[2]),
            lost: Number(session[3]),
            rate: Number(session[4]),
            profit: session[5],
            currency: session[6],
        };
    }
    return null;
};

/** The parts of a finished bot contract the chat shares. */
export type TTradeLike = {
    is_completed?: boolean;
    profit?: number | string;
    currency?: string;
    display_name?: string;
    underlying?: string;
    contract_type?: string;
    barrier?: number | string | null;
    buy_price?: number | string;
    tick_count?: number | string;
    entry_tick?: number | string;
    exit_tick?: number | string;
    date_start?: number | string;
    contract_id?: number | string;
    transaction_ids?: { buy?: number | string };
};

const TRADE_TYPES: Record<string, string> = {
    CALL: 'Rise',
    PUT: 'Fall',
    CALLE: 'Rise',
    PUTE: 'Fall',
    DIGITOVER: 'Over',
    DIGITUNDER: 'Under',
    DIGITMATCH: 'Matches',
    DIGITDIFF: 'Differs',
    DIGITEVEN: 'Even',
    DIGITODD: 'Odd',
    ACCU: 'Accumulators',
    MULTUP: 'Multiplier up',
    MULTDOWN: 'Multiplier down',
};

const DIGIT_BARRIER = new Set(['DIGITOVER', 'DIGITUNDER', 'DIGITMATCH', 'DIGITDIFF']);

export const tradeType = (trade: TTradeLike) => {
    const type = trade.contract_type ?? '';
    const name = TRADE_TYPES[type] ?? type;
    const barrier = trade.barrier;
    return DIGIT_BARRIER.has(type) && barrier !== undefined && barrier !== null && barrier !== ''
        ? `${name} ${barrier}`
        : name;
};

/** The market's name: its display name, else the name for its symbol, else the symbol. */
export const marketName = (trade: TTradeLike, names: Record<string, string> = {}) =>
    trade.display_name || names[(trade.underlying ?? '').toUpperCase()] || trade.underlying || '';

/** Keeps shared values plain: no separators or characters the card format uses. */
const plain = (text: unknown) =>
    String(text ?? '')
        .replace(/[·\n]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

const money = (n: number) => Math.abs(n).toFixed(2);

/** The time part of a contract's start ("2026-12-15 21:25:03 GMT" → "21:25:03 GMT"). */
const timeOf = (start: TTradeLike['date_start']) => {
    if (typeof start === 'number') return new Date(start * 1000).toISOString().slice(11, 19) + ' GMT';
    const match = /(\d{1,2}:\d{2}:\d{2})(.*)$/.exec(String(start ?? ''));
    return match ? `${match[1]}${match[2]}`.trim() : '';
};

/**
 * The message that shares one finished trade as a receipt, e.g.
 * "🏆 Won +0.95 USD · Volatility 75 Index · Over 3 · Stake 1.00 · Payout 1.95 · Ticks 1 · Entry 1234.56 · Exit 1234.78 · Ref 5551234".
 */
export const tradeText = (trade: TTradeLike, names: Record<string, string> = {}): string | null => {
    if (!trade.is_completed) return null;
    const profit = Number(trade.profit);
    if (!Number.isFinite(profit)) return null;
    const currency = plain(trade.currency);
    const parts = [profit > 0 ? `${WON} +${money(profit)} ${currency}` : `${LOST} -${money(profit)} ${currency}`];
    const market = plain(marketName(trade, names));
    const type = plain(tradeType(trade));
    if (market) parts.push(market);
    if (market && type) parts.push(type);
    const stake = Number(trade.buy_price);
    const values: Record<(typeof FIELDS)[number][1], string> = {
        stake: Number.isFinite(stake) && trade.buy_price !== undefined ? stake.toFixed(2) : '',
        payout:
            Number.isFinite(stake) && trade.buy_price !== undefined && profit > 0 ? (stake + profit).toFixed(2) : '',
        ticks: plain(trade.tick_count),
        entry: plain(trade.entry_tick),
        exit: plain(trade.exit_tick),
        time: plain(timeOf(trade.date_start)),
        ref: plain(trade.transaction_ids?.buy ?? trade.contract_id),
    };
    FIELDS.forEach(([label, key]) => {
        if (values[key]) parts.push(`${label} ${values[key]}`);
    });
    return parts.join(SEP).trim();
};

/** The message that shares this session's results, e.g. "📊 Session · 12 trades · 8W 4L · 67% · +3.40 USD". */
export const sessionText = (trades: TTradeLike[]): string | null => {
    const done = trades.filter(t => t.is_completed && Number.isFinite(Number(t.profit)));
    if (!done.length) return null;
    const won = done.filter(t => Number(t.profit) > 0).length;
    const total = done.reduce((sum, t) => sum + Number(t.profit), 0);
    const currency = done.find(t => t.currency)?.currency ?? '';
    const rate = Math.round((won / done.length) * 100);
    const sign = total < 0 ? '-' : '+';
    return `📊 Session${SEP}${done.length} trades${SEP}${won}W ${done.length - won}L${SEP}${rate}%${SEP}${sign}${money(total)} ${currency}`.trim();
};

/**
 * One message listing every finished trade: totals for all of them, then a line per trade, newest first, as many
 * as fit in a message ("latest N" when some are left out), e.g.
 * "📋 Trades · 6 · 4W 2L · +2.88 USD\n+0.81 · 1HZ25V · Fall · 46022817019\n…".
 */
export const tradesText = (trades: TTradeLike[], max = MAX_TEXT): string | null => {
    const done = trades.filter(t => t.is_completed && Number.isFinite(Number(t.profit)));
    if (!done.length) return null;
    const won = done.filter(t => Number(t.profit) > 0).length;
    const total = done.reduce((sum, t) => sum + Number(t.profit), 0);
    const currency = plain(done.find(t => t.currency)?.currency);
    const head = `📋 Trades${SEP}${done.length}${SEP}${won}W ${done.length - won}L${SEP}${total < 0 ? '-' : '+'}${money(total)} ${currency}`;
    const lines = done.map(t => {
        const profit = Number(t.profit);
        return [
            `${profit > 0 ? '+' : '-'}${money(profit)}`,
            plain(t.underlying || t.display_name || '?'),
            plain(tradeType(t)),
            plain(t.transaction_ids?.buy ?? t.contract_id),
        ]
            .filter(Boolean)
            .join(SEP);
    });
    const build = (n: number) => [n < done.length ? `${head}${SEP}latest ${n}` : head, ...lines.slice(0, n)].join('\n');
    let n = lines.length;
    while (n > 1 && build(n).length > max) n -= 1;
    return build(n);
};

export type TToken = { type: 'text' | 'mention' | 'tag'; value: string; me?: boolean };

const WORD = /[\p{L}\p{N}_]/u;
const TAG = /^#[\p{L}\p{N}_]{2,20}/u;

/** Splits a message into text, @mentions of people in the room and #tags. */
export const tokenize = (text: string, names: string[], my_name = ''): TToken[] => {
    const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
    const tokens: TToken[] = [];
    let plain_text = '';
    const flush = () => {
        if (plain_text) tokens.push({ type: 'text', value: plain_text });
        plain_text = '';
    };
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        const before = i > 0 ? text[i - 1] : ' ';
        if ((ch === '@' || ch === '#') && !WORD.test(before)) {
            if (ch === '@') {
                const rest = text.slice(i + 1).toLowerCase();
                const name = sorted.find(
                    n => rest.startsWith(n.toLowerCase()) && !WORD.test(text.charAt(i + 1 + n.length))
                );
                if (name) {
                    flush();
                    const value = text.slice(i, i + 1 + name.length);
                    tokens.push({
                        type: 'mention',
                        value,
                        me: !!my_name && name.toLowerCase() === my_name.toLowerCase(),
                    });
                    i += value.length;
                    continue;
                }
            } else {
                const tag = TAG.exec(text.slice(i));
                if (tag) {
                    flush();
                    tokens.push({ type: 'tag', value: tag[0] });
                    i += tag[0].length;
                    continue;
                }
            }
        }
        plain_text += ch;
        i += 1;
    }
    flush();
    return tokens;
};

/** Whether the text mentions this name with @. */
export const mentions = (text: string, name: string) =>
    !!name && tokenize(text, [name], name).some(t => t.type === 'mention' && t.me);

/** The names people in the room post with, most recent first. */
export const roomNames = (messages: TChatMessage[]) => {
    const names: string[] = [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const name = messages[i].name;
        if (!names.some(n => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
    return names;
};

/** The @name being typed at the end of the text, if any. */
export const mentionQuery = (text: string): string | null => {
    const match = /(?:^|\s)@([^@\s][^@\n]{0,23}|)$/u.exec(text);
    return match ? match[1] : null;
};

export const MOOD_WINDOW_MS = 3 * 60 * 60 * 1000;

/** The room's mood: 📈 and 📉 votes on messages of the last few hours. */
export const roomMood = (messages: TChatMessage[], reactions: TChatReactions, now = Date.now()) => {
    let up = 0;
    let down = 0;
    messages.forEach(m => {
        if (now - m.ts > MOOD_WINDOW_MS) return;
        up += reactions[m.id]?.up?.length ?? 0;
        down += reactions[m.id]?.down?.length ?? 0;
    });
    const total = up + down;
    if (!total) return null;
    return { up, down, bullish: Math.round((up / total) * 100) };
};

export const TOP_MIN_MESSAGES = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Who posted most in the last day (at least TOP_MIN_MESSAGES messages), for the 🔥 badge. */
export const topChatter = (messages: TChatMessage[], now = Date.now()): string | null => {
    const counts = new Map<string, number>();
    messages.forEach(m => {
        if (now - m.ts <= DAY_MS) counts.set(m.uid, (counts.get(m.uid) ?? 0) + 1);
    });
    let top: string | null = null;
    let best = TOP_MIN_MESSAGES - 1;
    counts.forEach((n, uid) => {
        if (n > best) {
            best = n;
            top = uid;
        }
    });
    return top;
};

/** Messages whose text or sender matches the search (a #tag matches that tag). */
export const searchMessages = (messages: TChatMessage[], query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(m => m.text.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
};
