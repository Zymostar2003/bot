import { observable, runInAction } from 'mobx';
import { startSignalBot } from '@/utils/agent/start-signal-bot';
import { act, fireEvent, render, screen } from '@testing-library/react';
import RiseFallTrade from '../rise-fall-trade';

jest.mock('@/utils/agent/start-signal-bot', () => ({ startSignalBot: jest.fn(() => Promise.resolve()) }));
jest.mock('@/external/bot-skeleton', () => ({
    api_base: { active_symbols: [{ symbol: '1HZ10V', market: 'synthetic_index', submarket: 'random_index' }] },
}));

const store = {
    signal_engine: observable({ symbol: '1HZ10V' }),
    run_panel: observable({ is_running: false }),
    dashboard: { setActiveTab: jest.fn() },
};
jest.mock('@/hooks/useStore', () => ({ useStore: () => store }));

const start = startSignalBot as jest.Mock;

describe('RiseFallTrade', () => {
    beforeEach(() => {
        start.mockClear();
        runInAction(() => {
            store.run_panel.is_running = false;
        });
    });

    it.each([
        ['Rise', 'CALL', 'RISE'],
        ['Fall', 'PUT', 'FALL'],
    ])('%s sets the bot to the asset, runs it and comes back to the Signal Engine', async (name, contract, label) => {
        render(<RiseFallTrade />);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
        });
        expect(start).toHaveBeenCalledWith(
            {
                contract,
                barrier: null,
                label,
                symbol: '1HZ10V',
                market: 'synthetic_index',
                submarket: 'random_index',
            },
            'auto',
            store,
            { return_tab: 6 }
        );
    });

    it('is off while a bot is running', () => {
        runInAction(() => {
            store.run_panel.is_running = true;
        });
        render(<RiseFallTrade />);
        expect(screen.getByRole('button', { name: /Rise/ })).toBeDisabled();
        expect(screen.getByRole('button', { name: /Fall/ })).toBeDisabled();
        expect(screen.getByText('Bot running: stop it to switch')).toBeInTheDocument();
    });
});
