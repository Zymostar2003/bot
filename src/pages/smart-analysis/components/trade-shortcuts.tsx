import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { TBotContract } from '@/utils/agent/even-odd-bot';
import { openRiskManagerBot } from '@/utils/agent/open-risk-manager';
import { TSaContractType } from '@/utils/smart-analysis/types';

// Under the digit stats: one tap on a trade (Rise, Even, Over 3, Matches 7…) opens the Universal Risk Manager in
// Bot Builder, already set to that trade on the market being analysed. The user's own stake, martingale, take
// profit and stop loss are kept when that bot is already loaded (see openRiskManagerBot).

type TShortcut = { contract: TBotContract; label: string; tone: 'up' | 'down' };

export const SHORTCUTS: Record<TSaContractType, TShortcut[]> = {
    rise_fall: [
        { contract: 'CALL', label: 'Rise', tone: 'up' },
        { contract: 'PUT', label: 'Fall', tone: 'down' },
    ],
    even_odd: [
        { contract: 'DIGITEVEN', label: 'Even', tone: 'up' },
        { contract: 'DIGITODD', label: 'Odd', tone: 'down' },
    ],
    over_under: [
        { contract: 'DIGITOVER', label: 'Over', tone: 'up' },
        { contract: 'DIGITUNDER', label: 'Under', tone: 'down' },
    ],
    matches_differs: [
        { contract: 'DIGITMATCH', label: 'Matches', tone: 'up' },
        { contract: 'DIGITDIFF', label: 'Differs', tone: 'down' },
    ],
};

const NEEDS_DIGIT: Record<TSaContractType, boolean> = {
    rise_fall: false,
    even_odd: false,
    over_under: true,
    matches_differs: true,
};

const DIGITS = Array.from({ length: 10 }, (_, i) => i);

/** Over 9 and Under 0 can never win, so Deriv refuses them. */
export const isPossible = (contract: TBotContract, digit: number | null) =>
    !(contract === 'DIGITOVER' && digit === 9) && !(contract === 'DIGITUNDER' && digit === 0);

const TradeShortcuts = observer(() => {
    const { smart_analysis, dashboard } = useStore();
    const { contract_type, symbol, available_symbols, active_barrier } = smart_analysis;
    const [opening, setOpening] = React.useState<string | null>(null);
    const [error, setError] = React.useState('');

    const needs_digit = NEEDS_DIGIT[contract_type];
    const symbol_info = available_symbols.find(s => s.symbol === symbol);

    const open = async (shortcut: TShortcut) => {
        if (opening || !symbol) return;
        const barrier = needs_digit ? active_barrier : null;
        setOpening(shortcut.contract);
        setError('');
        try {
            await openRiskManagerBot({
                contract: shortcut.contract,
                barrier,
                symbol,
                market: symbol_info?.market ?? 'synthetic_index',
                submarket: symbol_info?.submarket ?? 'random_index',
            });
            dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
        } catch (e) {
            setError('Could not open the Universal Risk Manager. Please try again.');
            // eslint-disable-next-line no-console
            console.error('Failed to open the Universal Risk Manager:', e);
        } finally {
            setOpening(null);
        }
    };

    return (
        <section className='smart-analysis-shortcuts' aria-label='Trade this market'>
            <p className='smart-analysis-shortcuts__title'>
                {needs_digit
                    ? 'Pick a digit, then tap a trade to open it in the Universal Risk Manager'
                    : 'Tap a trade to open it in the Universal Risk Manager'}
            </p>
            {needs_digit && (
                <div className='smart-analysis-shortcuts__digits' role='group' aria-label='Digit'>
                    {DIGITS.map(digit => (
                        <button
                            key={digit}
                            type='button'
                            aria-pressed={digit === active_barrier}
                            className={classNames('smart-analysis-shortcuts__digit', {
                                'smart-analysis-shortcuts__digit--selected': digit === active_barrier,
                            })}
                            onClick={() => smart_analysis.setActiveBarrier(digit)}
                        >
                            {digit}
                        </button>
                    ))}
                </div>
            )}
            <div className='smart-analysis-shortcuts__trades'>
                {SHORTCUTS[contract_type].map(shortcut => {
                    const digit = needs_digit ? active_barrier : null;
                    const disabled =
                        !!opening ||
                        !symbol ||
                        (needs_digit && digit === null) ||
                        !isPossible(shortcut.contract, digit);
                    return (
                        <button
                            key={shortcut.contract}
                            type='button'
                            className={`smart-analysis-shortcuts__trade smart-analysis-shortcuts__trade--${shortcut.tone}`}
                            disabled={disabled}
                            aria-busy={opening === shortcut.contract}
                            onClick={() => open(shortcut)}
                        >
                            {opening === shortcut.contract
                                ? 'Opening…'
                                : `${shortcut.label}${digit !== null ? ` ${digit}` : ''}`}
                        </button>
                    );
                })}
            </div>
            {error && (
                <p className='smart-analysis-shortcuts__error' role='alert'>
                    {error}
                </p>
            )}
        </section>
    );
});

export default TradeShortcuts;
