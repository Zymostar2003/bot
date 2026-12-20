import React from 'react';
import { DerivStream } from '@/utils/deriv-websocket';

type TTick = { epoch: number; quote: number };
import './recent-ticks.scss';

// A small live strip in the phone run panel: the last 9 digits of the bot's market for digit trades, or whether
// each of the last 9 ticks went up (R, rise) or down (F, fall) for Rise/Fall and other trades.

export const RECENT_TICKS_COUNT = 9;
const DEFAULT_SYMBOL = '1HZ100V';

export type TStripMode = 'digits' | 'risefall';
export type TStripItem = { label: string; tone: 'even' | 'odd' | 'rise' | 'fall' | 'flat' };

/** The last digit of each quote, shown with the market's decimals (so 123.40 ends in 0). */
export const lastDigits = (quotes: number[], pip_size: number, count = RECENT_TICKS_COUNT): TStripItem[] =>
    quotes.slice(-count).map(quote => {
        const text = quote.toFixed(pip_size);
        const digit = Number(text[text.length - 1]);
        return { label: String(digit), tone: digit % 2 === 0 ? 'even' : 'odd' };
    });

/** R when a tick is higher than the one before, F when lower, = when the same. */
export const directions = (quotes: number[], count = RECENT_TICKS_COUNT): TStripItem[] => {
    const items: TStripItem[] = [];
    const recent = quotes.slice(-(count + 1));
    for (let i = 1; i < recent.length; i++) {
        if (recent[i] > recent[i - 1]) items.push({ label: 'R', tone: 'rise' });
        else if (recent[i] < recent[i - 1]) items.push({ label: 'F', tone: 'fall' });
        else items.push({ label: '=', tone: 'flat' });
    }
    return items;
};

type TWorkspaceBlock = { getFieldValue: (name: string) => string | null };
type TWorkspace = { getBlocksByType: (type: string) => TWorkspaceBlock[] };

/** The market and trade type of the bot in Bot Builder (a Volatility 100 (1s) digits strip when there is none). */
export const readBotMarket = (): { symbol: string; mode: TStripMode } => {
    try {
        const workspace = (window.Blockly as unknown as { derivWorkspace?: TWorkspace } | undefined)?.derivWorkspace;
        const symbol = workspace?.getBlocksByType('trade_definition_market')[0]?.getFieldValue('SYMBOL_LIST');
        const category = workspace
            ?.getBlocksByType('trade_definition_tradetype')[0]
            ?.getFieldValue('TRADETYPECAT_LIST');
        return {
            symbol: symbol || DEFAULT_SYMBOL,
            mode: !category || category === 'digits' ? 'digits' : 'risefall',
        };
    } catch {
        return { symbol: DEFAULT_SYMBOL, mode: 'digits' };
    }
};

const useBotMarket = () => {
    const [market, setMarket] = React.useState(readBotMarket);
    React.useEffect(() => {
        // The user can change the bot's market in Bot Builder while the panel is open.
        const timer = setInterval(() => {
            const next = readBotMarket();
            setMarket(current => (current.symbol === next.symbol && current.mode === next.mode ? current : next));
        }, 2000);
        return () => clearInterval(timer);
    }, []);
    return market;
};

const RecentTicks = () => {
    const { symbol, mode } = useBotMarket();
    const [quotes, setQuotes] = React.useState<number[]>([]);
    const [pip_size, setPipSize] = React.useState(2);

    React.useEffect(() => {
        setQuotes([]);
        const keep = (list: number[]) => list.slice(-(RECENT_TICKS_COUNT + 1));
        const stream = new DerivStream({ tag: 'RunPanelTicks' });
        stream.subscribeTicks(
            symbol,
            (tick: TTick, pips: number) => {
                setPipSize(pips);
                setQuotes(current => keep([...current, tick.quote]));
            },
            (ticks: TTick[], pips: number) => {
                setPipSize(pips);
                setQuotes(keep(ticks.map(tick => tick.quote)));
            }
        );
        return () => stream.destroy();
    }, [symbol]);

    const items = mode === 'digits' ? lastDigits(quotes, pip_size) : directions(quotes);
    const label = mode === 'digits' ? `Last digits of ${symbol}` : `Last ticks of ${symbol}: R rise, F fall`;

    return (
        <ol className='recent-ticks' aria-label={label} data-testid='recent-ticks'>
            {items.map((item, index) => (
                <li
                    key={index}
                    className={`recent-ticks__item recent-ticks__item--${item.tone}${
                        index === items.length - 1 ? ' recent-ticks__item--latest' : ''
                    }`}
                >
                    {item.label}
                </li>
            ))}
        </ol>
    );
};

export default RecentTicks;
