import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PastTicksTest from '../past-ticks-test';

jest.mock('@deriv-com/translations', () => ({
    localize: (text: string, values?: Record<string, unknown>) =>
        text.replace(/{{(\w+)}}/g, (_: string, key: string) => String(values?.[key] ?? '')),
}));

const mockStore = {
    client: { is_logged_in: true, currency: 'USD', balance: '250.00' },
    run_panel: { is_running: false },
    dashboard: { setActiveTab: jest.fn() },
    save_modal: { bot_name: '' },
    dbot: { shouldRunBot: jest.fn(() => true), generateCode: jest.fn() },
};
jest.mock('@/hooks/useStore', () => ({ useStore: () => mockStore }));
jest.mock('@/components/shared', () => ({ getDecimalPlaces: () => 2 }));

const mockLoadBot = jest.fn();
jest.mock('../open-bot', () => ({
    loadBotIntoBuilder: (...args: unknown[]) => mockLoadBot(...args),
    workspaceXml: () => '<bot as it was/>',
}));
const mockIsSameBot = jest.fn();
jest.mock('@/utils/agent/even-odd-bot', () => ({ isSameBot: (...args: unknown[]) => mockIsSameBot(...args) }));

const mockSend = jest.fn();
jest.mock('@/external/bot-skeleton', () => ({
    api_base: {
        api: { send: (...args: unknown[]) => mockSend(...args) },
        is_authorized: true,
    },
}));

const mockContractsFor = { name: "Bot Builder's store of contracts" };
jest.mock('@/external/bot-skeleton/services/api/api-helpers', () => ({
    __esModule: true,
    default: {
        get instance() {
            return { contracts_for: mockContractsFor };
        },
    },
}));

const mockChangeSetting = jest.fn((_workspace: unknown, _id: string, value: number) => value);
const OVER = { value: 'DIGITOVER', name: 'Over' };
const UNDER = { value: 'DIGITUNDER', name: 'Under' };
const mockBotBuilder = {
    market: 'R_25',
    contract_types: { value: 'DIGITOVER', options: [OVER, UNDER], bought: [OVER] } as {
        value: string;
        options: { value: string; name: string }[];
        bought: { value: string; name: string }[];
    },
};
const mockChangeMarket = jest.fn();
const mockChangeContractType = jest.fn();
const mockOffersTradeType = jest.fn();
const OVER_UNDER = {
    market: 'synthetic_index',
    submarket: 'random_index',
    category: 'digits',
    trade_type: 'overunder',
    name: 'Over/Under',
};
jest.mock('@/utils/past-ticks/bot-workspace', () => ({
    readSettings: () => [
        { id: 'tp', name: 'Take Profit', value: 3 },
        { id: 'sl', name: 'Stop Loss', value: 10 },
    ],
    botMarket: () => mockBotBuilder.market,
    listsFilled: async () => undefined,
    marketOptions: () => [
        { symbol: 'R_10', name: 'Volatility 10 Index' },
        { symbol: 'R_25', name: 'Volatility 25 Index' },
        { symbol: '1HZ100V', name: 'Volatility 100 (1s) Index' },
        { symbol: 'RB100', name: 'Range Break 100 Index' },
    ],
    botContractTypes: () => mockBotBuilder.contract_types,
    changeContractType: (...args: unknown[]) => mockChangeContractType(...args),
    botTradeType: () => OVER_UNDER,
    offersTradeType: (...args: unknown[]) => mockOffersTradeType(...args),
    changeMarket: (...args: unknown[]) => mockChangeMarket(...args),
    changeSetting: (workspace: unknown, id: string, value: number) => mockChangeSetting(workspace, id, value),
    generateTestCode: () => 'BOT CODE',
}));

const mockRunTest = jest.fn();
jest.mock('@/utils/past-ticks/run-test', () => ({
    runPastTicksTest: (...args: unknown[]) => mockRunTest(...args),
}));

const BOT = {
    id: 'over-two-recovery',
    name: 'Bot 2',
    description: 'Test bot',
    badge: 'PREMIUM',
    loadXml: () => Promise.resolve('<xml/>'),
};

const DONE = {
    status: 'done',
    ticks: { count: 43000, first: 1800000000, last: 1800086000 },
    prices: { a: { payout: 1.4, ask_price: 1 }, b: { payout: 3.91, ask_price: 2 } },
    result: {
        status: 'done',
        first_time: 1800002000,
        last_time: 1800086000,
        missing: [],
        trades: [
            {
                run: 0,
                time: 1800003000,
                exit_time: 1800003002,
                contract_type: 'DIGITOVER',
                stake: 1,
                profit: 0.4,
                won: true,
                legs: [],
            },
            {
                run: 0,
                time: 1800003010,
                exit_time: 1800003012,
                contract_type: 'DIGITOVER',
                stake: 1,
                profit: -1,
                won: false,
                legs: [],
            },
            {
                run: 0,
                time: 1800003020,
                exit_time: 1800003022,
                contract_type: 'DIGITOVER',
                stake: 2,
                profit: 1.91,
                won: true,
                legs: [],
            },
        ],
        runs: [
            { start: 1800002000, end: 1800003022, trades: 3, profit: 1.31, ended: 'stopped', note: 'Kichele' },
            { start: 1800003024, end: 1800086000, trades: 0, profit: 0, ended: 'cut_off' },
        ],
    },
};

describe('past-ticks test dialog', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockStore.run_panel.is_running = false;
        mockStore.client.is_logged_in = true;
        (window as unknown as { Blockly: unknown }).Blockly = { derivWorkspace: { id: 'main' } };
        mockLoadBot.mockResolvedValue(undefined);
        mockRunTest.mockResolvedValue(DONE);
        mockBotBuilder.market = 'R_25';
        mockChangeMarket.mockImplementation(async (_workspace: unknown, symbol: string) => {
            mockBotBuilder.market = symbol;
            return 'changed';
        });
        mockOffersTradeType.mockResolvedValue(true);
        mockBotBuilder.contract_types = { value: 'DIGITOVER', options: [OVER, UNDER], bought: [OVER] };
        mockChangeContractType.mockImplementation(async (_workspace: unknown, value: string) => {
            mockBotBuilder.contract_types = { ...mockBotBuilder.contract_types, value };
            return 'changed';
        });
        mockIsSameBot.mockReturnValue(false);
        mockStore.save_modal.bot_name = '';
    });

    /** Opens the test, picks `symbol` as the market and starts the test. */
    const startOn = async (symbol: string) => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Market'), { target: { value: symbol } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
    };

    it('opens the bot in Bot Builder quietly and shows the settings it starts with', async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        expect(await screen.findByLabelText('Take Profit')).toHaveValue('3');
        expect(screen.getByLabelText('Stop Loss')).toHaveValue('10');
        expect(mockLoadBot).toHaveBeenCalledWith('<xml/>', 'Bot 2', { quiet: true });
        expect(screen.getByRole('dialog')).toHaveTextContent('The last 24 hours of Volatility 25 Index (R_25)');
    });

    it('leaves a running bot alone', async () => {
        mockStore.run_panel.is_running = true;
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('A bot is running. Stop it first');
        expect(mockLoadBot).not.toHaveBeenCalled();
    });

    it('puts the settings into the bot, runs the test on its code and shows what would have happened', async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Take Profit'), { target: { value: '5' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockChangeSetting).toHaveBeenCalledWith({ id: 'main' }, 'tp', 5);
        expect(mockChangeSetting).toHaveBeenCalledWith({ id: 'main' }, 'sl', 10);
        expect(mockStore.dbot.shouldRunBot).toHaveBeenCalled();
        expect(mockRunTest).toHaveBeenCalledWith(
            expect.objectContaining({
                code: 'BOT CODE',
                symbol: 'R_25',
                currency: 'USD',
                decimals: 2,
                balance: 250,
                hours: 24,
            })
        );
        const dialog = screen.getByRole('dialog');
        await waitFor(() => expect(dialog).toHaveTextContent('+1.31 USD'));
        expect(dialog).toHaveTextContent('Settings tested: Contract type Over · Take Profit 5 · Stop Loss 10');
        expect(dialog).toHaveTextContent('66.7%');
        expect(dialog).toHaveTextContent('It stopped with the message “Kichele” once.');
        expect(dialog).toHaveTextContent(
            'Every win paid what Deriv offers your account for that contract and stake (2 prices asked).'
        );
        expect(dialog).toHaveTextContent('The last run had not traded yet when the ticks ran out.');
        // The prices are fetched through the app's connection.
        const { send } = mockRunTest.mock.calls[0][0];
        await send({ ping: 1 });
        expect(mockSend).toHaveBeenCalledWith({ ping: 1 });
    });

    it('says 1 contract, 1 price and 1 trade in the singular', async () => {
        mockStore.client.is_logged_in = false;
        let finish: (outcome: unknown) => void = () => undefined;
        mockRunTest.mockImplementation(({ onProgress }) => {
            onProgress({ step: 'prices', count: 1 });
            return new Promise(resolve => {
                finish = resolve;
            });
        });
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        await screen.findByLabelText('Take Profit');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent('Asking Deriv the price of 1 contract Bot 2 buys…');
        await act(async () => {
            finish({
                ...DONE,
                prices: { a: { payout: 1.4, ask_price: 1 } },
                result: {
                    ...DONE.result,
                    runs: [
                        DONE.result.runs[0],
                        { start: 1800003024, end: 1800086000, trades: 1, profit: 0.4, ended: 'cut_off' },
                    ],
                },
            });
        });
        await waitFor(() =>
            expect(dialog).toHaveTextContent(
                "Every win paid Deriv's public price for that contract and stake (1 price asked). Log in to test"
            )
        );
        expect(dialog).toHaveTextContent(
            'The last run was still going when the ticks ran out, at +0.40 USD after 1 trade.'
        );
    });

    it("tests another of the markets the bot's market block offers, set in the bot as Run trades it", async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        const market = await screen.findByLabelText('Market');
        expect(market).toHaveValue('R_25');
        expect(
            within(market)
                .getAllByRole('option')
                .map(option => option.textContent)
        ).toEqual(['Volatility 10 Index', 'Volatility 25 Index', 'Volatility 100 (1s) Index', 'Range Break 100 Index']);
        fireEvent.change(market, { target: { value: '1HZ100V' } });
        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveTextContent('The last 24 hours of Volatility 100 (1s) Index (1HZ100V)');
        // Picking it changes nothing in Bot Builder until the test starts.
        expect(mockChangeMarket).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        // First, as Bot Builder would: does the market offer the contracts the bot buys?
        expect(mockOffersTradeType).toHaveBeenCalledWith(mockContractsFor, OVER_UNDER, '1HZ100V');
        expect(mockChangeMarket).toHaveBeenCalledWith({ id: 'main' }, '1HZ100V', expect.any(Object));
        expect(mockRunTest).toHaveBeenCalledWith(expect.objectContaining({ symbol: '1HZ100V' }));
        await waitFor(() => expect(dialog).toHaveTextContent('Bot 2 on Volatility 100 (1s) Index'));
        // Should Bot Builder change more than the market, the bot is loaded again as it was just before.
        mockLoadBot.mockClear();
        await mockChangeMarket.mock.calls[0][2].restore();
        expect(mockLoadBot).toHaveBeenCalledWith('<bot as it was/>', 'Bot 2', { quiet: true });
    });

    it("leaves the bot as it is on a market that doesn't offer its contracts", async () => {
        mockOffersTradeType.mockResolvedValue(false);
        await startOn('RB100');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            "Range Break 100 Index doesn't offer Over/Under contracts, which Bot 2 buys. Pick another market."
        );
        expect(mockChangeMarket).not.toHaveBeenCalled();
        expect(mockRunTest).not.toHaveBeenCalled();
        // Another pick, and it runs.
        mockOffersTradeType.mockResolvedValue(true);
        fireEvent.change(screen.getByLabelText('Market'), { target: { value: 'R_10' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockRunTest).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'R_10' }));
    });

    it("doesn't change the market when Deriv doesn't say which contracts it offers", async () => {
        mockOffersTradeType.mockResolvedValue(null);
        await startOn('RB100');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            "Deriv didn't say which contracts Range Break 100 Index offers. Try again in a moment."
        );
        expect(mockChangeMarket).not.toHaveBeenCalled();
    });

    it('stops waiting for that answer after 15 seconds', async () => {
        mockOffersTradeType.mockReturnValue(new Promise(() => undefined));
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Market'), { target: { value: 'R_10' } });
        jest.useFakeTimers();
        try {
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
            });
            await act(async () => {
                await jest.advanceTimersByTimeAsync(14999);
            });
            expect(screen.queryByRole('alert')).toBeNull();
            await act(async () => {
                await jest.advanceTimersByTimeAsync(1);
            });
            expect(screen.getByRole('alert')).toHaveTextContent(
                "Deriv didn't say which contracts Volatility 10 Index offers. Try again in a moment."
            );
            expect(mockChangeMarket).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('says so when Bot Builder changed more than the market and the test put the bot back', async () => {
        mockChangeMarket.mockResolvedValue('put_back');
        await startOn('R_10');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Changing the market to Volatility 10 Index made Bot Builder change other parts of Bot 2 too, so the test put Bot 2 back as it was. Pick another market.'
        );
        expect(mockRunTest).not.toHaveBeenCalled();
    });

    it("says so when the test couldn't put the bot back", async () => {
        mockChangeMarket.mockResolvedValue('changed_more');
        await startOn('R_10');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Changing the market to Volatility 10 Index made Bot Builder change other parts of Bot 2 too, and the test could not put them back. Load Bot 2 again before you run it.'
        );
        expect(mockRunTest).not.toHaveBeenCalled();
    });

    it("still says so after Stop: the bot in Bot Builder isn't as it was", async () => {
        let finish: (change: string) => void = () => undefined;
        mockChangeMarket.mockReturnValue(
            new Promise(resolve => {
                finish = resolve;
            })
        );
        await startOn('R_10');
        fireEvent.click(screen.getByRole('button', { name: 'Stop test' }));
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => {
            finish('changed_more');
        });
        expect(screen.getByRole('alert')).toHaveTextContent('the test could not put them back. Load Bot 2 again');
        expect(mockRunTest).not.toHaveBeenCalled();
    });

    it('tests another contract type of its trade type, set in the bot as Run buys it', async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        const contract = await screen.findByLabelText('Contract type');
        expect(contract).toHaveValue('DIGITOVER');
        fireEvent.change(contract, { target: { value: 'DIGITUNDER' } });
        expect(mockChangeContractType).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockChangeContractType).toHaveBeenCalledWith({ id: 'main' }, 'DIGITUNDER', expect.any(Object));
        expect(mockChangeMarket).not.toHaveBeenCalled();
        expect(mockRunTest).toHaveBeenCalled();
        expect(
            await screen.findByText('Settings tested: Contract type Under · Take Profit 3 · Stop Loss 10')
        ).toBeInTheDocument();
    });

    it('stops, and says so, when changing the contract type changed more of the bot', async () => {
        mockChangeContractType.mockResolvedValue('put_back');
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Contract type'), { target: { value: 'DIGITUNDER' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Changing the contract type to Under made Bot Builder change other parts of Bot 2 too, so the test put Bot 2 back as it was. Pick another contract type.'
        );
        expect(mockRunTest).not.toHaveBeenCalled();
    });

    it('says why a bot whose blocks pick the contract has none to set', async () => {
        mockBotBuilder.contract_types = { value: 'both', options: [OVER, UNDER], bought: [OVER, UNDER] };
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        expect(
            await screen.findByText(
                'Contract type: Bot 2’s own blocks choose it (Over, Under), so there is none to set here.'
            )
        ).toBeInTheDocument();
        expect(screen.queryByLabelText('Contract type')).toBeNull();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockChangeContractType).not.toHaveBeenCalled();
        expect(await screen.findByText('Settings tested: Take Profit 3 · Stop Loss 10')).toBeInTheDocument();
    });

    it('tests your copy in Bot Builder as it is, with your changes, and can start from the bot as it comes', async () => {
        mockStore.save_modal.bot_name = 'Bot 2';
        mockIsSameBot.mockReturnValue(true);
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        const dialog = await screen.findByRole('dialog');
        await waitFor(() =>
            expect(dialog).toHaveTextContent(
                'Bot 2 is tested as it is in Bot Builder, with any changes you made there.'
            )
        );
        expect(mockIsSameBot).toHaveBeenCalledWith('<bot as it was/>', '<xml/>');
        expect(mockLoadBot).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start from Bot 2 as it comes instead' }));
        });
        expect(mockLoadBot).toHaveBeenCalledWith('<xml/>', 'Bot 2', { quiet: true });
        await waitFor(() => expect(dialog).toHaveTextContent('Bot 2 is open in Bot Builder.'));
        expect(screen.queryByRole('button', { name: 'Start from Bot 2 as it comes instead' })).toBeNull();
    });

    it("takes the copy the Scanner set up, and puts it back under Bot Builder's name for it", async () => {
        mockStore.save_modal.bot_name = 'Bot 2 (OVER 3)';
        mockIsSameBot.mockReturnValue(true);
        mockChangeMarket.mockImplementation(async () => 'changed');
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Market'), { target: { value: 'R_10' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockLoadBot).not.toHaveBeenCalled();
        await mockChangeMarket.mock.calls[0][2].restore();
        expect(mockLoadBot).toHaveBeenCalledWith('<bot as it was/>', 'Bot 2 (OVER 3)', { quiet: true });
    });

    it('loads the bot when Bot Builder holds another one, even one with the same variables', async () => {
        mockStore.save_modal.bot_name = 'Even/Odd Switcher';
        mockIsSameBot.mockReturnValue(true);
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        await screen.findByLabelText('Market');
        expect(mockLoadBot).toHaveBeenCalledWith('<xml/>', 'Bot 2', { quiet: true });
        expect(screen.getByRole('dialog')).toHaveTextContent('Bot 2 is open in Bot Builder.');
    });

    it("doesn't touch the market when the bot's own is tested", async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        await screen.findByLabelText('Market');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(mockOffersTradeType).not.toHaveBeenCalled();
        expect(mockChangeMarket).not.toHaveBeenCalled();
        expect(mockChangeContractType).not.toHaveBeenCalled();
        expect(mockRunTest).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'R_25' }));
    });

    it('refuses a setting that is not a number', async () => {
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        fireEvent.change(await screen.findByLabelText('Stop Loss'), { target: { value: 'ten' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(screen.getByRole('alert')).toHaveTextContent('Stop Loss must be a number.');
        expect(mockRunTest).not.toHaveBeenCalled();
    });

    it("says plainly when it can't replay the bot", async () => {
        mockRunTest.mockResolvedValue({ status: 'unsupported', feature: 'candles' });
        render(<PastTicksTest bot={BOT} onClose={jest.fn()} />);
        await screen.findByLabelText('Take Profit');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Start test' }));
        });
        expect(await screen.findByRole('alert')).toHaveTextContent(
            "It uses candles, which the test can't replay exactly as Deriv would, so it doesn't guess."
        );
    });

    it('closes on Escape', async () => {
        const onClose = jest.fn();
        render(<PastTicksTest bot={BOT} onClose={onClose} />);
        await screen.findByLabelText('Take Profit');
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalled();
    });
});
