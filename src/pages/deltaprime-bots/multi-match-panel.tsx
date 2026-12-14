import React from 'react';
import { observer } from 'mobx-react-lite';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useStore } from '@/hooks/useStore';
import {
    fetchMatchPayout,
    MULTI_MATCH_DEFAULT_DIGITS,
    MULTI_MATCH_MIN_STAKE,
    MultiMatchBot,
    TMultiMatchSettings,
    TMultiMatchState,
    TSend,
    validateMultiMatch,
} from '@/utils/multi-match-bot';
import { addNetworkBusyCheck } from '@/utils/network-recovery';
import './multi-match-panel.scss';

export const MULTI_MATCH_SYMBOLS = [
    { symbol: '1HZ100V', name: 'Volatility 100 (1s) Index' },
    { symbol: '1HZ75V', name: 'Volatility 75 (1s) Index' },
    { symbol: '1HZ50V', name: 'Volatility 50 (1s) Index' },
    { symbol: '1HZ25V', name: 'Volatility 25 (1s) Index' },
    { symbol: '1HZ10V', name: 'Volatility 10 (1s) Index' },
    { symbol: 'R_100', name: 'Volatility 100 Index' },
    { symbol: 'R_75', name: 'Volatility 75 Index' },
    { symbol: 'R_50', name: 'Volatility 50 Index' },
    { symbol: 'R_25', name: 'Volatility 25 Index' },
    { symbol: 'R_10', name: 'Volatility 10 Index' },
];

const send: TSend = request => {
    const api = api_base.api as { send: TSend } | undefined;
    if (!api) return Promise.reject(new Error('Not connected yet.'));
    return api.send(request);
};

// One bot for the whole page: it keeps trading when the user switches tabs and this panel unmounts.
const listeners = new Set<(state: TMultiMatchState) => void>();
const bot = new MultiMatchBot(send, state => listeners.forEach(listener => listener(state)));
// A refresh would leave its contracts unwatched: the connection recovery waits while it runs.
addNetworkBusyCheck(() => bot.state.is_running);

const useBotState = () => {
    const [state, setState] = React.useState(bot.state);
    React.useEffect(() => {
        listeners.add(setState);
        setState(bot.state);
        return () => {
            listeners.delete(setState);
        };
    }, []);
    return state;
};

const money = (value: number, currency: string) => `${value < 0 ? '−' : ''}${Math.abs(value).toFixed(2)} ${currency}`;

const MultiMatchPanel = observer(() => {
    const { client } = useStore();
    const state = useBotState();
    const [digits, setDigits] = React.useState<string[]>(MULTI_MATCH_DEFAULT_DIGITS.map(String));
    const [symbol, setSymbol] = React.useState('1HZ100V');
    const [stake, setStake] = React.useState('1');
    const [ticks, setTicks] = React.useState('1');
    const [take_profit, setTakeProfit] = React.useState('10');
    const [stop_loss, setStopLoss] = React.useState('20');
    const [recovery, setRecovery] = React.useState('1');
    const [payout, setPayout] = React.useState<number | null>(null);

    const is_logged_in = !!client?.is_logged_in;
    // Logged out, the client store holds a placeholder currency: price in USD instead.
    const currency = is_logged_in
        ? (api_base.account_info as { currency?: string })?.currency || client?.currency || 'USD'
        : 'USD';
    const settings: TMultiMatchSettings = {
        digits: digits.filter(digit => digit.trim() !== '').map(Number),
        stake: Number(stake),
        symbol,
        currency,
        ticks: Number(ticks),
        take_profit: Number(take_profit) || 0,
        stop_loss: Number(stop_loss) || 0,
        recovery: Number(recovery),
    };
    const problems = validateMultiMatch(settings);
    const preview_key = JSON.stringify([settings.digits.length, settings.stake, symbol, currency, settings.ticks]);

    // What a round makes or loses, from Deriv's own price for one Matches contract.
    React.useEffect(() => {
        setPayout(null);
        if (problems.length) return undefined;
        let is_current = true;
        const timer = setTimeout(() => {
            fetchMatchPayout(send, settings, settings.stake)
                .then(value => is_current && setPayout(value))
                .catch(() => is_current && setPayout(null));
        }, 400);
        return () => {
            is_current = false;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [preview_key, problems.length]);

    const round_cost = settings.stake * settings.digits.length;
    const setDigit = (index: number, value: string) =>
        setDigits(current => current.map((digit, i) => (i === index ? value.replace(/[^0-9]/g, '').slice(-1) : digit)));

    return (
        <section className='multi-match' aria-labelledby='multi-match-title'>
            <header className='multi-match__header'>
                <h3 id='multi-match-title' className='multi-match__title'>
                    Multi-Digit Matches
                </h3>
                <p className='multi-match__intro'>
                    Buys one Matches contract per digit at the same moment. If one of your digits comes up, that
                    contract pays out and the others lose their stake. If none does, every stake is lost.
                </p>
            </header>

            <fieldset className='multi-match__digits' disabled={state.is_running}>
                <legend>Digits</legend>
                {digits.map((digit, index) => (
                    <input
                        key={index}
                        className='multi-match__digit'
                        inputMode='numeric'
                        aria-label={`Digit ${index + 1}`}
                        value={digit}
                        onChange={event => setDigit(index, event.target.value)}
                    />
                ))}
            </fieldset>

            <div className='multi-match__fields'>
                <label>
                    Market
                    <select value={symbol} onChange={e => setSymbol(e.target.value)} disabled={state.is_running}>
                        {MULTI_MATCH_SYMBOLS.map(option => (
                            <option key={option.symbol} value={option.symbol}>
                                {option.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label>
                    Stake per digit ({currency})
                    <input
                        type='number'
                        min={MULTI_MATCH_MIN_STAKE}
                        step='0.01'
                        value={stake}
                        onChange={e => setStake(e.target.value)}
                        disabled={state.is_running}
                    />
                </label>
                <label>
                    Ticks
                    <input
                        type='number'
                        min={1}
                        max={10}
                        value={ticks}
                        onChange={e => setTicks(e.target.value)}
                        disabled={state.is_running}
                    />
                </label>
                <label>
                    Take profit ({currency})
                    <input
                        type='number'
                        min={0}
                        value={take_profit}
                        onChange={e => setTakeProfit(e.target.value)}
                        disabled={state.is_running}
                    />
                </label>
                <label>
                    Stop loss ({currency})
                    <input
                        type='number'
                        min={0}
                        value={stop_loss}
                        onChange={e => setStopLoss(e.target.value)}
                        disabled={state.is_running}
                    />
                </label>
                <label>
                    Stake × after a losing round
                    <input
                        type='number'
                        min={1}
                        max={10}
                        step='0.1'
                        value={recovery}
                        onChange={e => setRecovery(e.target.value)}
                        disabled={state.is_running}
                    />
                </label>
            </div>

            {problems.length > 0 ? (
                <p className='multi-match__problem' role='alert'>
                    {problems.join(' ')}
                </p>
            ) : (
                <p className='multi-match__preview' data-testid='multi-match-preview'>
                    Each round stakes {money(round_cost, currency)}.{' '}
                    {payout
                        ? `If one digit wins: ${money(payout - round_cost, currency)}. If none wins: ${money(-round_cost, currency)}.`
                        : 'Getting the payout…'}
                </p>
            )}

            <div className='multi-match__actions'>
                {state.is_running ? (
                    <button type='button' className='multi-match__stop' onClick={() => bot.stop()}>
                        Stop
                    </button>
                ) : (
                    <button
                        type='button'
                        className='multi-match__start'
                        disabled={!is_logged_in || problems.length > 0}
                        onClick={() => bot.start(settings)}
                    >
                        Start
                    </button>
                )}
                {!is_logged_in && <span className='multi-match__hint'>Log in to trade.</span>}
            </div>

            <dl className='multi-match__stats'>
                <div>
                    <dt>Rounds</dt>
                    <dd>{state.wins + state.losses}</dd>
                </div>
                <div>
                    <dt>Won</dt>
                    <dd>{state.wins}</dd>
                </div>
                <div>
                    <dt>Lost</dt>
                    <dd>{state.losses}</dd>
                </div>
                <div>
                    <dt>Profit</dt>
                    <dd className={state.total_profit < 0 ? 'is-loss' : 'is-profit'}>
                        {money(state.total_profit, currency)}
                    </dd>
                </div>
            </dl>
            {state.message && (
                <p className='multi-match__message' role='status'>
                    {state.message}
                </p>
            )}

            {state.rounds.length > 0 && (
                <ol className='multi-match__rounds' aria-label='Last rounds'>
                    {state.rounds.slice(0, 10).map(round => (
                        <li key={round.number} className={round.won ? 'is-profit' : 'is-loss'}>
                            <span>#{round.number}</span>
                            <span>
                                {round.contracts.map(contract => (
                                    <b
                                        key={contract.digit}
                                        className={contract.digit === round.exit_digit ? 'is-hit' : undefined}
                                    >
                                        {contract.digit}
                                    </b>
                                ))}
                            </span>
                            <span>{money(round.profit, currency)}</span>
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
});

export default MultiMatchPanel;
