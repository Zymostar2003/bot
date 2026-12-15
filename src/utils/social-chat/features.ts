import type { TChatMessage, TChatReactions } from './types';

/**
 * Trading features of the community chat. Everything is plain message text, so the database rules need no
 * change: cards and polls are recognised by how the text starts, and poll votes are the 📈 / 📉 reactions.
 */

export const POLL_PREFIX = '🗳️ Poll: ';
const WON = '🏆 Won';
const LOST = '💔 Lost';
const SEP = ' · ';

export type TCard =
    | { kind: 'trade'; won: boolean; amount: string; currency: string; market: string; detail?: string }
    | { kind: 'session'; trades: number; won: number; lost: number; rate: number; profit: string; currency: string }
    | { kind: 'poll'; question: string };

const TRADE = /^(🏆 Won|💔 Lost) ([+-]?\d+(?:\.\d+)?) ([A-Za-z]{2,6})(?: · ([^·\n]+?))?(?: · ([^·\n]+))?$/u;
const SESSION = /^📊 Session · (\d+) trades · (\d+)W (\d+)L · (\d+)% · ([+-]?\d+(?:\.\d+)?) ([A-Za-z]{2,6})$/u;

/** A trade card, session card or poll, if the text is one. */
export const parseCard = (text: string): TCard | null => {
    if (text.startsWith(POLL_PREFIX)) {
        const question = text.slice(POLL_PREFIX.length).trim();
        return question ? { kind: 'poll', question } : null;
    }
    const trade = TRADE.exec(text);
    if (trade) {
        return {
            kind: 'trade',
            won: trade[1] === WON,
            amount: trade[2],
            currency: trade[3],
            market: trade[4]?.trim() ?? '',
            detail: trade[5]?.trim() || undefined,
        };
    }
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

/** The parts of a finished contract the chat shares. */
export type TTradeLike = {
    is_completed?: boolean;
    profit?: number | string;
    currency?: string;
    display_name?: string;
    contract_type?: string;
    barrier?: number | string | null;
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

const tradeType = (trade: TTradeLike) => {
    const type = trade.contract_type ?? '';
    const name = TRADE_TYPES[type] ?? type;
    const barrier = trade.barrier;
    return DIGIT_BARRIER.has(type) && barrier !== undefined && barrier !== null && barrier !== ''
        ? `${name} ${barrier}`
        : name;
};

/** Keeps shared names plain: no separators or characters the card format uses. */
const plain = (text: string) => text.replace(/[·\n]/g, ' ').replace(/\s+/g, ' ').trim();

const money = (n: number) => Math.abs(n).toFixed(2);

/** The message that shares one finished trade, e.g. "🏆 Won +0.95 USD · Volatility 75 Index · Over 3". */
export const tradeText = (trade: TTradeLike): string | null => {
    if (!trade.is_completed) return null;
    const profit = Number(trade.profit);
    if (!Number.isFinite(profit)) return null;
    const parts = [
        profit > 0
            ? `${WON} +${money(profit)} ${trade.currency ?? ''}`
            : `${LOST} -${money(profit)} ${trade.currency ?? ''}`,
    ];
    const market = plain(trade.display_name ?? '');
    const type = plain(tradeType(trade));
    if (market) parts.push(market);
    if (market && type) parts.push(type);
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
