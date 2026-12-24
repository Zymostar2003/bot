import React from 'react';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { getDecimalPlaces } from '@/components/shared';
import { DBOT_TABS } from '@/constants/bot-contents';
import { api_base } from '@/external/bot-skeleton';
import ApiHelpers from '@/external/bot-skeleton/services/api/api-helpers';
import { useStore } from '@/hooks/useStore';
import { isSameBot } from '@/utils/agent/even-odd-bot';
import {
    botContractTypes,
    botMarket,
    botTradeType,
    changeContractType,
    changeMarket,
    changeSetting,
    generateTestCode,
    listsFilled,
    marketOptions,
    offersTradeType,
    readSettings,
    TBotChange,
    TBotContractTypes,
    TBotSetting,
    TContractsFor,
    TMarketOption,
    TTestDbot,
    TTestWorkspace,
} from '@/utils/past-ticks/bot-workspace';
import { TSend } from '@/utils/past-ticks/deriv-data';
import { runPastTicksTest, TTestOutcome, TTestProgress } from '@/utils/past-ticks/run-test';
import { hourByHour, summarise } from '@/utils/past-ticks/summary';
import { localize } from '@deriv-com/translations';
import { TDeltaprimeBot } from './bots';
import { loadBotIntoBuilder, workspaceXml } from './open-bot';
import PastTicksChart from './past-ticks-chart';
import './past-ticks-test.scss';

// "Test on past ticks": opens a Deltaprime bot in Bot Builder (as Load bot does), or takes the user's copy already
// there, lets the user change the numbers it starts with, its market and its contract type, and replays its own code
// on the market's last 24 hours of ticks at Deriv's prices (utils/past-ticks). Nothing is bought; the results say
// what the bot would have done.

const HOURS = 24;
const MINUS = '\u2212';

const MARKET_NAMES: Record<string, string> = {
    R_10: 'Volatility 10 Index',
    R_25: 'Volatility 25 Index',
    R_50: 'Volatility 50 Index',
    R_75: 'Volatility 75 Index',
    R_100: 'Volatility 100 Index',
};
const marketName = (symbol: string) => {
    const one_second = /^1HZ(\d+)V$/.exec(symbol);
    if (one_second) return `Volatility ${one_second[1]} (1s) Index`;
    return MARKET_NAMES[symbol] ?? symbol;
};

/** Bot Builder's store of each market's contracts (services/api/contracts-for.js), once it has one. */
const contractsFor = () =>
    (ApiHelpers as unknown as { instance: { contracts_for?: TContractsFor } | null }).instance?.contracts_for;

/** What `promise` gives within ms, or null when it fails or takes longer. */
const within = <T,>(promise: Promise<T>, ms: number): Promise<T | null> =>
    new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), ms);
        promise.then(
            value => {
                clearTimeout(timer);
                resolve(value);
            },
            () => {
                clearTimeout(timer);
                resolve(null);
            }
        );
    });

const clock = (epoch: number) =>
    new Date(epoch * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const dayClock = (epoch: number) =>
    new Date(epoch * 1000).toLocaleString([], {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });

/** The app's Deriv connection once it is ready: the account's when signed in, so prices are the account's. */
const connect = async (signed_in: boolean, timeout_ms = 15000): Promise<TSend> => {
    const started = Date.now();
    while (!(api_base.api && (!signed_in || api_base.is_authorized))) {
        if (Date.now() - started > timeout_ms) {
            throw new Error(
                signed_in
                    ? localize('Not connected to your Deriv account yet. Try again in a moment.')
                    : localize('Not connected to Deriv yet. Try again in a moment.')
            );
        }
        await new Promise(resolve => setTimeout(resolve, 300));
    }
    return request => api_base.api.send(request);
};

const workspaceNow = () =>
    (window.Blockly as unknown as { derivWorkspace?: TTestWorkspace } | undefined)?.derivWorkspace ?? null;

type TPhase =
    | { kind: 'opening' }
    | { kind: 'blocked'; message: string }
    | { kind: 'ready'; error?: string }
    | { kind: 'running'; progress: TTestProgress | null }
    | {
          kind: 'result';
          outcome: TTestOutcome;
          symbol: string;
          /** The contract type tested, for a bot of one contract type. */
          contract?: string;
          settings: { name: string; value: number }[];
          signed_in: boolean;
          currency: string;
          decimals: number;
      };

const ProgressText = ({ progress, symbol, name }: { progress: TTestProgress | null; symbol: string; name: string }) => {
    if (!progress) return <p>{localize('Preparing the test…')}</p>;
    if (progress.step === 'ticks') {
        return (
            <>
                <p>
                    {localize('Reading {{symbol}} ticks from Deriv: {{ticks}} ticks, {{hours}} of {{total}} hours', {
                        symbol,
                        ticks: progress.ticks.toLocaleString(),
                        hours: Math.min(HOURS, progress.hours).toFixed(1),
                        total: HOURS,
                    })}
                </p>
                <progress max={HOURS} value={Math.min(HOURS, progress.hours)} />
            </>
        );
    }
    if (progress.step === 'prices') {
        return (
            <p>
                {progress.count === 1
                    ? localize('Asking Deriv the price of 1 contract {{name}} buys…', { name })
                    : localize('Asking Deriv the price of {{count}} contracts {{name}} buys (each stake it uses)…', {
                          count: progress.count.toLocaleString(),
                          name,
                      })}
            </p>
        );
    }
    return (
        <p>
            {progress.pass === 1
                ? localize('Replaying {{name}} on the ticks…', { name })
                : localize("Replaying again with Deriv's prices (round {{pass}})…", { pass: progress.pass })}
        </p>
    );
};

const Results = ({ phase, name }: { phase: Extract<TPhase, { kind: 'result' }>; name: string }) => {
    const { outcome, symbol, decimals, currency } = phase;
    const grouped = (value: number) =>
        Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    const signed = (value: number) => {
        const rounded = Number(value.toFixed(decimals));
        return `${rounded > 0 ? '+' : ''}${rounded < 0 ? MINUS : ''}${grouped(rounded)}`;
    };
    const money = (value: number) => `${signed(value)} ${currency}`;
    const plain = (value: number) => `${grouped(value)} ${currency}`;

    if (outcome.status === 'unsupported') {
        return (
            <div className='past-ticks-test__notice' role='alert'>
                <strong>{localize("This bot can't be tested on past ticks")}</strong>
                <p>
                    {localize(
                        "It uses {{feature}}, which the test can't replay exactly as Deriv would, so it doesn't guess.",
                        { feature: outcome.feature }
                    )}
                </p>
            </div>
        );
    }
    if (outcome.status === 'failed') {
        return (
            <div className='past-ticks-test__notice' role='alert'>
                <strong>{localize('The test could not finish')}</strong>
                <p>{outcome.message}</p>
            </div>
        );
    }
    if (outcome.status !== 'done') return null;

    const { result } = outcome;
    const summary = summarise(result.trades, result.runs, decimals);
    const hours = hourByHour(result.trades, decimals);
    const prices_asked = Object.keys(outcome.prices).length;
    const asked =
        prices_asked === 1
            ? localize('1 price asked')
            : localize('{{count}} prices asked', { count: prices_asked.toLocaleString() });
    const tiles = [
        { label: localize('Profit'), value: money(summary.profit) },
        { label: localize('Trades'), value: summary.trades.toLocaleString() },
        {
            label: localize('Trades won'),
            value: summary.win_rate === null ? '–' : `${summary.win_rate.toFixed(1)}%`,
        },
        { label: localize('Worst drop'), value: plain(summary.worst_drop) },
    ];
    const details = [
        { label: localize('Staked in total'), value: plain(summary.staked) },
        {
            label: localize('Profit per 100 staked'),
            value: summary.per_100 === null ? '–' : money(summary.per_100),
        },
        { label: localize('Biggest stake'), value: plain(summary.biggest_stake) },
        { label: localize('Longest run of losses'), value: summary.longest_losing_streak.toLocaleString() },
    ];

    return (
        <div className='past-ticks-test__results'>
            <p className='past-ticks-test__span'>
                {localize('{{name}} on {{market}}, {{from}} to {{to}} (your time), {{ticks}} ticks.', {
                    name,
                    market: marketName(symbol),
                    from: dayClock(result.first_time),
                    to: dayClock(result.last_time),
                    ticks: outcome.ticks.count.toLocaleString(),
                })}
            </p>
            {(phase.settings.length > 0 || phase.contract) && (
                <p className='past-ticks-test__span'>
                    {localize('Settings tested: {{settings}}', {
                        settings: [
                            ...(phase.contract ? [`${localize('Contract type')} ${phase.contract}`] : []),
                            ...phase.settings.map(({ name: setting, value }) => `${setting} ${value}`),
                        ].join(' · '),
                    })}
                </p>
            )}
            {result.error && (
                <div className='past-ticks-test__notice' role='alert'>
                    <strong>
                        {localize('The bot stopped with an error at {{time}}', { time: clock(result.error.time) })}
                    </strong>
                    <p>{result.error.message}</p>
                </div>
            )}
            <div className='past-ticks-test__tiles'>
                {tiles.map(tile => (
                    <div key={tile.label} className='past-ticks-test__tile'>
                        <span className='past-ticks-test__tile-label'>{tile.label}</span>
                        <span className='past-ticks-test__tile-value'>{tile.value}</span>
                    </div>
                ))}
            </div>
            <dl className='past-ticks-test__details'>
                {details.map(item => (
                    <div key={item.label}>
                        <dt>{item.label}</dt>
                        <dd>{item.value}</dd>
                    </div>
                ))}
            </dl>
            <section className='past-ticks-test__section'>
                <h3>{localize('Total profit through the day')}</h3>
                {summary.trades ? (
                    <PastTicksChart
                        curve={summary.curve}
                        from={result.first_time}
                        to={result.last_time}
                        format={signed}
                        clock={clock}
                    />
                ) : (
                    <p>{localize('The bot made no trades on these ticks.')}</p>
                )}
            </section>
            <section className='past-ticks-test__section'>
                <h3>{localize('Runs')}</h3>
                <p>
                    {localize(
                        'Each time the bot stopped itself, the test pressed Reset and Run again on the next tick, as if you restarted it straight away.'
                    )}
                </p>
                <ul className='past-ticks-test__runs'>
                    <li>
                        {summary.finished_runs === 1
                            ? localize('1 run finished: {{profit}} ended in profit, {{loss}} in loss.', {
                                  profit: summary.runs_in_profit.toLocaleString(),
                                  loss: summary.runs_in_loss.toLocaleString(),
                              })
                            : localize('{{count}} runs finished: {{profit}} ended in profit, {{loss}} in loss.', {
                                  count: summary.finished_runs.toLocaleString(),
                                  profit: summary.runs_in_profit.toLocaleString(),
                                  loss: summary.runs_in_loss.toLocaleString(),
                              })}
                    </li>
                    {summary.average_run !== null && (
                        <li>
                            {localize('A finished run made {{average}} on average.', {
                                average: money(Number(summary.average_run.toFixed(decimals))),
                            })}
                        </li>
                    )}
                    {summary.stop_notes.map(({ note, runs }) => (
                        <li key={note}>
                            {runs === 1
                                ? localize('It stopped with the message “{{note}}” once.', { note })
                                : localize('It stopped with the message “{{note}}” {{runs}} times.', {
                                      note,
                                      runs: runs.toLocaleString(),
                                  })}
                        </li>
                    ))}
                    {summary.cut_off_run && (
                        <li>
                            {summary.cut_off_run.trades === 0
                                ? localize('The last run had not traded yet when the ticks ran out.')
                                : summary.cut_off_run.trades === 1
                                  ? localize(
                                        'The last run was still going when the ticks ran out, at {{profit}} after 1 trade.',
                                        { profit: money(summary.cut_off_run.profit) }
                                    )
                                  : localize(
                                        'The last run was still going when the ticks ran out, at {{profit}} after {{trades}} trades.',
                                        {
                                            profit: money(summary.cut_off_run.profit),
                                            trades: summary.cut_off_run.trades.toLocaleString(),
                                        }
                                    )}
                        </li>
                    )}
                </ul>
            </section>
            {hours.length > 0 && (
                <details className='past-ticks-test__section past-ticks-test__hours'>
                    <summary>{localize('Hour by hour (table)')}</summary>
                    <table>
                        <thead>
                            <tr>
                                <th scope='col'>{localize('Hour')}</th>
                                <th scope='col'>{localize('Trades')}</th>
                                <th scope='col'>{localize('Profit')}</th>
                                <th scope='col'>{localize('Total')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {hours.map(hour => (
                                <tr key={hour.start}>
                                    <th scope='row'>{`${clock(hour.start)}–${clock(hour.start + 3600)}`}</th>
                                    <td>{hour.trades.toLocaleString()}</td>
                                    <td>{signed(hour.profit)}</td>
                                    <td>{signed(hour.total)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </details>
            )}
            <section className='past-ticks-test__section past-ticks-test__fine-print'>
                <h3>{localize('What this test does and does not show')}</h3>
                <ul>
                    <li>
                        {localize(
                            "It ran {{name}}'s own code, the code Run uses, on {{market}}'s real ticks. Nothing was bought.",
                            { name, market: symbol }
                        )}
                    </li>
                    <li>
                        {phase.signed_in
                            ? localize(
                                  'Every win paid what Deriv offers your account for that contract and stake ({{asked}}).',
                                  { asked }
                              )
                            : localize(
                                  "Every win paid Deriv's public price for that contract and stake ({{asked}}). Log in to test with your account's prices, which can be lower.",
                                  { asked }
                              )}
                    </li>
                    <li>
                        {localize(
                            'It assumes each buy reached Deriv before the next tick, as on a fast connection. AI mode is not part of the test.'
                        )}
                    </li>
                    <li>
                        {localize(
                            'One past day can look better or worse than the next. It shows how the bot behaves, not what it will make.'
                        )}
                    </li>
                </ul>
            </section>
        </div>
    );
};

type TProps = { bot: TDeltaprimeBot; onClose: () => void };

const PastTicksTest = observer(({ bot, onClose }: TProps) => {
    const store = useStore();
    const { client, run_panel, dashboard, save_modal } = store;
    const dbot = store.dbot as TTestDbot;
    const [phase, setPhase] = React.useState<TPhase>({ kind: 'opening' });
    const [settings, setSettings] = React.useState<TBotSetting[]>([]);
    const [values, setValues] = React.useState<Record<string, string>>({});
    // The market to test: the bot's own until the user picks another of the markets its market block offers.
    const [symbol, setSymbol] = React.useState('');
    const [markets, setMarkets] = React.useState<TMarketOption[]>([]);
    // The contract type to test: the bot's own until the user picks another of its trade type.
    const [contract, setContract] = React.useState('');
    const [contract_types, setContractTypes] = React.useState<TBotContractTypes | null>(null);
    // The user's own copy in Bot Builder is tested, with what they changed in it, rather than the bot's file.
    const [own_copy, setOwnCopy] = React.useState(false);
    const abort_ref = React.useRef<AbortController | null>(null);
    const sheet_ref = React.useRef<HTMLElement | null>(null);
    const mounted_ref = React.useRef(true);
    React.useEffect(() => {
        mounted_ref.current = true;
        return () => {
            mounted_ref.current = false;
        };
    }, []);

    // The name Bot Builder has for the bot it holds: this bot's, or the Scanner's "Universal Risk Manager (OVER 3)".
    const builderName = () => save_modal?.bot_name || bot.name;

    // Bot Builder holding this bot already (its name, and every variable of its file): the user's copy.
    const isOwnCopy = (template: string) => {
        const name = save_modal?.bot_name ?? '';
        return (name === bot.name || name.startsWith(`${bot.name} (`)) && isSameBot(workspaceXml(), template);
    };

    // Reads the bot in Bot Builder into the dialog, once Bot Builder has filled its lists: false when it's gone.
    const readBot = async (workspace: TTestWorkspace, gone: () => boolean) => {
        await listsFilled(workspace);
        if (gone()) return false;
        const found = readSettings(workspace);
        setSettings(found);
        setValues(Object.fromEntries(found.map(setting => [setting.id, String(setting.value)])));
        const market = botMarket(workspace) ?? '';
        const offered = marketOptions(workspace);
        setSymbol(market);
        setMarkets(
            market && !offered.some(option => option.symbol === market)
                ? [{ symbol: market, name: marketName(market) }, ...offered]
                : offered
        );
        const types = botContractTypes(workspace);
        setContract(types?.value ?? '');
        setContractTypes(types);
        return true;
    };

    const cannotOpen = (e: unknown) =>
        setPhase({
            kind: 'blocked',
            message: localize('Could not open {{name}} in Bot Builder: {{error}}', {
                name: bot.name,
                error: (e as Error)?.message ?? String(e),
            }),
        });

    // Opens the bot in Bot Builder, the workspace Run uses, unless the user's copy is there already, and reads its
    // settings. A running bot is left alone.
    React.useEffect(() => {
        let gone = false;
        (async () => {
            if (run_panel.is_running) {
                setPhase({
                    kind: 'blocked',
                    message: localize(
                        'A bot is running. Stop it first: the test opens {{name}} in Bot Builder, where your running bot is.',
                        { name: bot.name }
                    ),
                });
                return;
            }
            try {
                const template = await bot.loadXml();
                const own = isOwnCopy(template);
                if (!own) await loadBotIntoBuilder(template, bot.name, { quiet: true });
                const workspace = workspaceNow();
                if (!workspace) throw new Error(localize('Bot Builder is not ready yet.'));
                if (gone) return;
                setOwnCopy(own);
                if (await readBot(workspace, () => gone)) setPhase({ kind: 'ready' });
            } catch (e) {
                if (!gone) cannotOpen(e);
            }
        })();
        return () => {
            gone = true;
            abort_ref.current?.abort();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Replaces the user's copy in Bot Builder with the bot as its file has it, as Load bot does.
    const startAfresh = async () => {
        setPhase({ kind: 'opening' });
        try {
            await loadBotIntoBuilder(await bot.loadXml(), bot.name, { quiet: true });
            const workspace = workspaceNow();
            if (!workspace) throw new Error(localize('Bot Builder is not ready yet.'));
            if (!mounted_ref.current) return;
            setOwnCopy(false);
            if (await readBot(workspace, () => !mounted_ref.current)) setPhase({ kind: 'ready' });
        } catch (e) {
            if (mounted_ref.current) cannotOpen(e);
        }
    };

    // Closes on Escape; the page behind doesn't scroll while the test is open.
    React.useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        sheet_ref.current?.focus();
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = overflow;
        };
    }, [onClose]);

    const start = async () => {
        const workspace = workspaceNow();
        if (!workspace) {
            setPhase({ kind: 'ready', error: localize('Bot Builder is not ready yet. Try again in a moment.') });
            return;
        }
        const used: { name: string; value: number }[] = [];
        for (const setting of settings) {
            const value = Number(String(values[setting.id] ?? '').replace(',', '.'));
            if (String(values[setting.id] ?? '').trim() === '' || !Number.isFinite(value)) {
                setPhase({ kind: 'ready', error: localize('{{name}} must be a number.', { name: setting.name }) });
                return;
            }
            const taken = changeSetting(workspace, setting.id, value);
            if (taken === null) {
                setPhase({ kind: 'ready', error: localize('Could not set {{name}}.', { name: setting.name }) });
                return;
            }
            used.push({ name: setting.name, value: taken });
        }
        setValues(current => {
            const next = { ...current };
            settings.forEach((setting, k) => {
                next[setting.id] = String(used[k].value);
            });
            return next;
        });
        const controller = new AbortController();
        abort_ref.current = controller;
        const fail = (error: string) => {
            if (controller.signal.aborted) return;
            abort_ref.current = null;
            setPhase({ kind: 'ready', error });
        };
        setPhase({ kind: 'running', progress: null });
        // Loading the bot as it was just before a change, should Bot Builder change more than was asked.
        const restoreTo = (xml: string | null) =>
            xml ? () => loadBotIntoBuilder(xml, builderName(), { quiet: true }) : undefined;
        // Says what stopped a change of `setting`, if one did ('changed' and 'unchanged' go on).
        const stopped = (change: TBotChange, setting: string, value: string) => {
            if (change === 'changed' || change === 'unchanged') return false;
            if (change === 'changed_more') {
                // Said even after Stop (unless another test has started since): the bot isn't as it was.
                if (!controller.signal.aborted || !abort_ref.current) {
                    abort_ref.current = null;
                    setPhase({
                        kind: 'ready',
                        error: localize(
                            'Changing the {{setting}} to {{value}} made Bot Builder change other parts of {{name}} too, and the test could not put them back. Load {{name}} again before you run it.',
                            { setting, value, name: bot.name }
                        ),
                    });
                }
                return true;
            }
            fail(
                change === 'refused'
                    ? localize('Bot Builder did not take {{value}} as the {{setting}}.', { setting, value })
                    : localize(
                          'Changing the {{setting}} to {{value}} made Bot Builder change other parts of {{name}} too, so the test put {{name}} back as it was. Pick another {{setting}}.',
                          { setting, value, name: bot.name }
                      )
            );
            return true;
        };
        // Another market: set in the bot's market block, as loading the bot with it would, so Run trades it too.
        if (symbol && symbol !== botMarket(workspace)) {
            const market_name = marketLabel(symbol);
            const trade = botTradeType(workspace);
            const contracts = contractsFor();
            // A market that doesn't offer the bot's kind of contract: Bot Builder would switch the bot to another.
            if (trade && contracts) {
                const offered = await within(offersTradeType(contracts, trade, symbol), 15000);
                if (controller.signal.aborted) return;
                if (offered === null) {
                    fail(
                        localize("Deriv didn't say which contracts {{market}} offers. Try again in a moment.", {
                            market: market_name,
                        })
                    );
                    return;
                }
                if (!offered) {
                    fail(
                        localize(
                            "{{market}} doesn't offer {{trade_type}} contracts, which {{name}} buys. Pick another market.",
                            { market: market_name, trade_type: trade.name, name: bot.name }
                        )
                    );
                    return;
                }
            }
            const change = await changeMarket(workspace, symbol, { restore: restoreTo(workspaceXml()) });
            if (stopped(change, localize('market'), market_name)) return;
            if (controller.signal.aborted) return;
        }
        // Another contract type: set in the bot's Trade parameters block, as picking it there would.
        if (contract && contract_types && contract !== botContractTypes(workspace)?.value) {
            const change = await changeContractType(workspace, contract, { restore: restoreTo(workspaceXml()) });
            if (stopped(change, localize('contract type'), contractLabel(contract))) return;
            if (controller.signal.aborted) return;
        }
        // The same checks Run makes before it starts a bot (errors, missing blocks, stray blocks).
        if (!dbot.shouldRunBot()) {
            fail(localize('Bot Builder found a problem in this bot (see its Journal). Run would refuse it too.'));
            return;
        }
        let code: string;
        try {
            code = generateTestCode(dbot);
        } catch (e) {
            fail(localize("Could not read the bot's code: {{error}}", { error: (e as Error)?.message ?? e }));
            return;
        }
        const market = botMarket(workspace) ?? symbol;
        const signed_in = !!client.is_logged_in;
        const currency = client.currency || 'USD';
        const decimals = getDecimalPlaces(currency);
        let send: TSend;
        try {
            send = await connect(signed_in);
        } catch (e) {
            fail((e as Error).message);
            return;
        }
        if (controller.signal.aborted) return;
        const outcome = await runPastTicksTest({
            code,
            symbol: market,
            currency,
            decimals,
            balance: Number(client.balance) || 0,
            send,
            hours: HOURS,
            signal: controller.signal,
            onProgress: progress => {
                if (!controller.signal.aborted) setPhase({ kind: 'running', progress });
            },
        });
        if (controller.signal.aborted) return;
        abort_ref.current = null;
        const tested = botContractTypes(workspace);
        setPhase({
            kind: 'result',
            outcome,
            symbol: market,
            contract: tested && tested.value !== 'both' ? contractLabel(tested.value) : undefined,
            settings: used,
            signed_in,
            currency,
            decimals,
        });
    };

    const marketLabel = (value: string) => markets.find(option => option.symbol === value)?.name ?? marketName(value);
    const contractLabel = (value: string) =>
        contract_types?.options.find(option => option.value === value)?.name ?? value;
    // A bot of one contract type can be tested with another of its trade type (Over or Under); a bot set to "Both"
    // picks the contract in its own blocks.
    const can_pick_contract = !!contract_types && contract_types.value !== 'both' && contract_types.options.length > 1;
    const picks_itself = contract_types?.value === 'both' && contract_types.bought.length > 0;

    const stop = () => {
        abort_ref.current?.abort();
        abort_ref.current = null;
        setPhase({ kind: 'ready' });
    };

    const openInBuilder = () => {
        dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
        onClose();
    };

    return createPortal(
        <div className='past-ticks-test'>
            <div className='past-ticks-test__backdrop' onClick={onClose} />
            <section
                ref={sheet_ref}
                className='past-ticks-test__sheet'
                role='dialog'
                aria-modal='true'
                aria-labelledby='past-ticks-test-title'
                tabIndex={-1}
            >
                <header className='past-ticks-test__top'>
                    <span>
                        <h2 id='past-ticks-test-title'>
                            {localize('Test {{name}} on past ticks', { name: bot.name })}
                        </h2>
                        <span className='past-ticks-test__subtitle'>
                            {symbol
                                ? localize('The last {{hours}} hours of {{market}} ({{symbol}})', {
                                      hours: HOURS,
                                      market: marketLabel(symbol),
                                      symbol,
                                  })
                                : localize('The last {{hours}} hours of real ticks', { hours: HOURS })}
                        </span>
                    </span>
                    <button
                        type='button'
                        className='past-ticks-test__close'
                        onClick={onClose}
                        aria-label={localize('Close')}
                    >
                        ×
                    </button>
                </header>
                <div className='past-ticks-test__body'>
                    {phase.kind === 'opening' && (
                        <p>{localize('Opening {{name}} in Bot Builder…', { name: bot.name })}</p>
                    )}
                    {phase.kind === 'blocked' && (
                        <div className='past-ticks-test__notice' role='alert'>
                            <p>{phase.message}</p>
                        </div>
                    )}
                    {(phase.kind === 'ready' || phase.kind === 'running') && (
                        <>
                            <p className='past-ticks-test__intro'>
                                {own_copy
                                    ? localize(
                                          '{{name}} is tested as it is in Bot Builder, with any changes you made there. The test replays its code on the last {{hours}} hours of real ticks, with Deriv’s prices for every stake it uses, and shows what would have happened. Nothing is bought.',
                                          { name: bot.name, hours: HOURS }
                                      )
                                    : localize(
                                          '{{name}} is open in Bot Builder. The test replays its own code on the last {{hours}} hours of real ticks, with Deriv’s prices for every stake it uses, and shows what would have happened. Nothing is bought.',
                                          { name: bot.name, hours: HOURS }
                                      )}
                            </p>
                            {own_copy && phase.kind === 'ready' && (
                                <button type='button' className='past-ticks-test__link' onClick={startAfresh}>
                                    {localize('Start from {{name}} as it comes instead', { name: bot.name })}
                                </button>
                            )}
                            <fieldset className='past-ticks-test__settings' disabled={phase.kind === 'running'}>
                                <legend>{localize('Settings')}</legend>
                                {settings.length || markets.length > 1 || can_pick_contract || picks_itself ? (
                                    <div className='past-ticks-test__fields'>
                                        {markets.length > 1 && (
                                            <label className='past-ticks-test__field past-ticks-test__field--wide'>
                                                <span>{localize('Market')}</span>
                                                <select
                                                    value={symbol}
                                                    onChange={event => setSymbol(event.target.value)}
                                                >
                                                    {markets.map(option => (
                                                        <option key={option.symbol} value={option.symbol}>
                                                            {option.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                        )}
                                        {can_pick_contract && (
                                            <label className='past-ticks-test__field'>
                                                <span>{localize('Contract type')}</span>
                                                <select
                                                    value={contract}
                                                    onChange={event => setContract(event.target.value)}
                                                >
                                                    {contract_types!.options.map(option => (
                                                        <option key={option.value} value={option.value}>
                                                            {option.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                        )}
                                        {picks_itself && (
                                            <p className='past-ticks-test__field past-ticks-test__field--wide past-ticks-test__note'>
                                                {localize(
                                                    'Contract type: {{name}}’s own blocks choose it ({{choices}}), so there is none to set here.',
                                                    {
                                                        name: bot.name,
                                                        choices: contract_types!.bought
                                                            .map(option => option.name)
                                                            .join(', '),
                                                    }
                                                )}
                                            </p>
                                        )}
                                        {settings.map(setting => (
                                            <label key={setting.id} className='past-ticks-test__field'>
                                                <span>{setting.name}</span>
                                                <input
                                                    type='text'
                                                    inputMode='decimal'
                                                    value={values[setting.id] ?? ''}
                                                    onChange={event =>
                                                        setValues(current => ({
                                                            ...current,
                                                            [setting.id]: event.target.value,
                                                        }))
                                                    }
                                                />
                                            </label>
                                        ))}
                                    </div>
                                ) : (
                                    <p>{localize('The bot is tested as it is in Bot Builder.')}</p>
                                )}
                                <p className='past-ticks-test__hint'>
                                    {localize('Changes go into the bot in Bot Builder, so Run uses what you test.')}
                                </p>
                            </fieldset>
                            {phase.kind === 'ready' && phase.error && (
                                <p className='past-ticks-test__error' role='alert'>
                                    {phase.error}
                                </p>
                            )}
                            {phase.kind === 'running' ? (
                                <div className='past-ticks-test__progress' role='status'>
                                    <ProgressText progress={phase.progress} symbol={symbol} name={bot.name} />
                                    <button type='button' className='past-ticks-test__secondary' onClick={stop}>
                                        {localize('Stop test')}
                                    </button>
                                </div>
                            ) : (
                                <button type='button' className='past-ticks-test__primary' onClick={start}>
                                    {localize('Start test')}
                                </button>
                            )}
                        </>
                    )}
                    {phase.kind === 'result' && (
                        <>
                            <Results phase={phase} name={bot.name} />
                            <div className='past-ticks-test__actions'>
                                <button
                                    type='button'
                                    className='past-ticks-test__secondary'
                                    onClick={() => setPhase({ kind: 'ready' })}
                                >
                                    {localize('Change settings and test again')}
                                </button>
                                <button type='button' className='past-ticks-test__primary' onClick={openInBuilder}>
                                    {localize('Open in Bot Builder')}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </section>
        </div>,
        document.body
    );
});

export default PastTicksTest;
