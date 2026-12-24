import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PastTicksTest from '../past-ticks-test';

jest.mock('@deriv-com/translations', () => ({
    localize: (text: string, values?: Record<string, unknown>) =>
        text.replace(/{{(\w+)}}/g, (_: string, key: string) => String(values?.[key] ?? '')),
}));

const mockStore = {
    client: { is_logged_in: true, currency: 'USD', balance: '250.00' },
    run_panel: { is_running: false },
    dashboard: { setActiveTab: jest.fn() },
    dbot: { shouldRunBot: jest.fn(() => true), generateCode: jest.fn() },
};
jest.mock('@/hooks/useStore', () => ({ useStore: () => mockStore }));
jest.mock('@/components/shared', () => ({ getDecimalPlaces: () => 2 }));

const mockLoadBot = jest.fn();
jest.mock('../open-bot', () => ({ loadBotIntoBuilder: (...args: unknown[]) => mockLoadBot(...args) }));

const mockSend = jest.fn();
jest.mock('@/external/bot-skeleton', () => ({
    api_base: {
        api: { send: (...args: unknown[]) => mockSend(...args) },
        is_authorized: true,
    },
}));

const mockChangeSetting = jest.fn((_workspace: unknown, _id: string, value: number) => value);
jest.mock('@/utils/past-ticks/bot-workspace', () => ({
    readSettings: () => [
        { id: 'tp', name: 'Take Profit', value: 3 },
        { id: 'sl', name: 'Stop Loss', value: 10 },
    ],
    botMarket: () => 'R_25',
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
    });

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
        expect(dialog).toHaveTextContent('Settings tested: Take Profit 5 · Stop Loss 10');
        expect(dialog).toHaveTextContent('66.7%');
        expect(dialog).toHaveTextContent('It stopped with the message “Kichele” once.');
        expect(dialog).toHaveTextContent(
            'Every win paid what Deriv offers your account for that contract and stake (2 prices asked).'
        );
        // The prices are fetched through the app's connection.
        const { send } = mockRunTest.mock.calls[0][0];
        await send({ ping: 1 });
        expect(mockSend).toHaveBeenCalledWith({ ping: 1 });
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
