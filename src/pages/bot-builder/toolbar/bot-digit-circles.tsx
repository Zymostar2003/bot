import React from 'react';
import ReactDOM from 'react-dom';
import DigitPercentCircles from '@/components/shared/digit-percent-circles';
import { api_base } from '@/external/bot-skeleton';
import { DerivStream } from '@/utils/deriv-websocket';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { TTick } from '@/utils/signal-engine/types';
import './bot-digit-circles.scss';

const MAX_TICKS = 1000;
const WORKSPACE_POLL_MS = 500;

type TBlock = { type: string; getFieldValue: (name: string) => string | null };
type TWorkspace = {
    getAllBlocks: () => TBlock[];
    addChangeListener: (listener: () => void) => void;
    removeChangeListener: (listener: () => void) => void;
};

const getWorkspace = () => (window.Blockly as unknown as { derivWorkspace?: TWorkspace } | undefined)?.derivWorkspace;

// The symbol picked in the bot's "Trade parameters" block (Market > Submarket > Symbol).
export const readBotSymbol = (workspace?: TWorkspace) =>
    workspace
        ?.getAllBlocks()
        .find(block => block.type === 'trade_definition_market')
        ?.getFieldValue('SYMBOL_LIST') ?? '';

// Follows the bot's market: re-reads it whenever the workspace changes.
export const useBotSymbol = (enabled: boolean) => {
    const [symbol, setSymbol] = React.useState('');

    React.useEffect(() => {
        if (!enabled) return undefined;
        let workspace: TWorkspace | undefined;
        const update = () => setSymbol(readBotSymbol(workspace));
        const attach = () => {
            workspace = getWorkspace();
            if (!workspace) return false;
            workspace.addChangeListener(update);
            update();
            return true;
        };
        let timer: ReturnType<typeof setInterval> | undefined;
        if (!attach()) {
            timer = setInterval(() => {
                if (attach() && timer) clearInterval(timer);
            }, WORKSPACE_POLL_MS);
        }
        return () => {
            if (timer) clearInterval(timer);
            workspace?.removeChangeListener(update);
        };
    }, [enabled]);

    return symbol;
};

// Last 1000 ticks of `symbol`, live, while `symbol` is set.
const useTicks = (symbol: string) => {
    const [ticks, setTicks] = React.useState<TTick[]>([]);
    const [pip_size, setPipSize] = React.useState(2);

    React.useEffect(() => {
        setTicks([]);
        if (!symbol) return undefined;
        const stream = new DerivStream({ tag: 'BotDigitCircles' });
        stream.subscribeTicks(
            symbol,
            (tick, pips) => {
                if (pips) setPipSize(pips);
                setTicks(prev => {
                    const last = prev[prev.length - 1];
                    if (last && last.epoch >= tick.epoch) return prev;
                    return [...prev.slice(-(MAX_TICKS - 1)), tick];
                });
            },
            (history, pips) => {
                if (pips) setPipSize(pips);
                setTicks(history.slice(-MAX_TICKS));
            }
        );
        return () => stream.destroy();
    }, [symbol]);

    return { ticks, pip_size };
};

const getSymbolName = (symbol: string) =>
    (api_base.active_symbols as { symbol: string; display_name: string }[] | undefined)?.find(s => s.symbol === symbol)
        ?.display_name ?? symbol;

type TBotDigitCirclesProps = {
    anchor: { top: number; left: number };
    onClose: () => void;
};

// Floating digit-percentage panel for the Bot Builder, next to the toolbar button that opened it.
const BotDigitCircles = ({ anchor, onClose }: TBotDigitCirclesProps) => {
    const symbol = useBotSymbol(true);
    const { ticks, pip_size } = useTicks(symbol);
    const history = React.useMemo(() => toFullHistoryTicks(ticks, pip_size), [ticks, pip_size]);

    return ReactDOM.createPortal(
        <div
            className='bot-digit-circles'
            style={{ top: anchor.top, left: anchor.left }}
            role='dialog'
            aria-label='Digit percentages'
        >
            <div className='bot-digit-circles__header'>
                <span className='bot-digit-circles__title'>
                    {symbol ? getSymbolName(symbol) : 'No market selected'}
                </span>
                <button type='button' className='bot-digit-circles__close' aria-label='Close' onClick={onClose}>
                    <svg width='14' height='14' viewBox='0 0 14 14' aria-hidden='true'>
                        <path
                            d='M2 2 L12 12 M12 2 L2 12'
                            stroke='currentColor'
                            strokeWidth='2.2'
                            strokeLinecap='round'
                        />
                    </svg>
                </button>
            </div>
            {symbol ? (
                <DigitPercentCircles history={history} />
            ) : (
                <div className='bot-digit-circles__hint'>Pick a market in the Trade parameters block.</div>
            )}
        </div>,
        document.body
    );
};

export default BotDigitCircles;
