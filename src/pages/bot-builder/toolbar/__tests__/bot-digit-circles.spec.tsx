import { act, render, screen } from '@testing-library/react';
import BotDigitCircles, { readBotSymbol } from '../bot-digit-circles';

const subscribeTicks = jest.fn();
const destroy = jest.fn();

jest.mock('@/utils/deriv-websocket', () => ({
    DerivStream: jest.fn().mockImplementation(() => ({ subscribeTicks, destroy })),
}));
jest.mock('@/external/bot-skeleton', () => ({
    api_base: { active_symbols: [{ symbol: 'R_10', display_name: 'Volatility 10 Index' }] },
}));

const makeWorkspace = (symbol: string) => {
    const listeners: (() => void)[] = [];
    const block = { type: 'trade_definition_market', getFieldValue: jest.fn(() => symbol) };
    return {
        block,
        listeners,
        workspace: {
            getAllBlocks: () => [block],
            addChangeListener: (fn: () => void) => listeners.push(fn),
            removeChangeListener: jest.fn(),
        },
    };
};

describe('BotDigitCircles', () => {
    afterEach(() => {
        delete (window as unknown as { Blockly?: unknown }).Blockly;
        jest.clearAllMocks();
    });

    it('reads the symbol from the Trade parameters block', () => {
        expect(readBotSymbol(makeWorkspace('R_10').workspace)).toBe('R_10');
        expect(readBotSymbol(undefined)).toBe('');
    });

    it("streams the bot's market and follows it when the market changes", () => {
        const { workspace, block, listeners } = makeWorkspace('R_10');
        (window as unknown as { Blockly: unknown }).Blockly = { derivWorkspace: workspace };

        render(<BotDigitCircles anchor={{ top: 0, left: 0 }} onClose={jest.fn()} />);
        expect(screen.getByText('Volatility 10 Index')).toBeInTheDocument();
        expect(subscribeTicks).toHaveBeenCalledWith('R_10', expect.any(Function), expect.any(Function));

        const onHistory = subscribeTicks.mock.calls[0][2];
        act(() =>
            onHistory(
                [
                    { epoch: 1, quote: 100.12 },
                    { epoch: 2, quote: 100.17 },
                ],
                2
            )
        );
        expect(screen.getAllByText('50.0%')).toHaveLength(2);

        block.getFieldValue.mockReturnValue('R_25');
        act(() => listeners.forEach(fn => fn()));
        expect(subscribeTicks).toHaveBeenLastCalledWith('R_25', expect.any(Function), expect.any(Function));
        expect(destroy).toHaveBeenCalled();
    });
});
