import { observable, runInAction } from 'mobx';
import { DBOT_TABS } from '@/constants/bot-contents';
import { openRiskManagerBot } from '@/utils/agent/open-risk-manager';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TradeShortcuts from '../trade-shortcuts';

jest.mock('@/utils/agent/open-risk-manager', () => ({ openRiskManagerBot: jest.fn() }));

const smart_analysis = observable({
    contract_type: 'even_odd',
    symbol: 'R_50',
    active_barrier: null as number | null,
    available_symbols: [{ symbol: 'R_50', market: 'synthetic_index', submarket: 'random_index' }],
    setActiveBarrier(n: number) {
        this.active_barrier = n;
    },
});
const dashboard = { setActiveTab: jest.fn() };

jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ smart_analysis, dashboard }) }));

const open = openRiskManagerBot as jest.Mock;

beforeEach(() => {
    open.mockReset().mockResolvedValue({ ok: true });
    dashboard.setActiveTab.mockReset();
    runInAction(() => {
        smart_analysis.contract_type = 'even_odd';
        smart_analysis.active_barrier = null;
    });
});

describe('TradeShortcuts', () => {
    it('opens the Universal Risk Manager on Even for the current market, then shows Bot Builder', async () => {
        render(<TradeShortcuts />);
        fireEvent.click(screen.getByRole('button', { name: 'Even' }));
        await waitFor(() => expect(dashboard.setActiveTab).toHaveBeenCalledWith(DBOT_TABS.BOT_BUILDER));
        expect(open).toHaveBeenCalledWith({
            contract: 'DIGITEVEN',
            barrier: null,
            symbol: 'R_50',
            market: 'synthetic_index',
            submarket: 'random_index',
        });
    });

    it('shows Rise and Fall for Rise/Fall', () => {
        runInAction(() => (smart_analysis.contract_type = 'rise_fall'));
        render(<TradeShortcuts />);
        expect(screen.getByRole('button', { name: 'Rise' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Fall' })).toBeInTheDocument();
    });

    it('needs a digit for Matches/Differs and passes it as the prediction', async () => {
        runInAction(() => (smart_analysis.contract_type = 'matches_differs'));
        render(<TradeShortcuts />);
        expect(screen.getByRole('button', { name: 'Matches' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: '7' }));
        fireEvent.click(screen.getByRole('button', { name: 'Differs 7' }));
        await waitFor(() =>
            expect(open).toHaveBeenCalledWith(expect.objectContaining({ contract: 'DIGITDIFF', barrier: 7 }))
        );
    });

    it('does not offer Over 9 or Under 0', () => {
        runInAction(() => (smart_analysis.contract_type = 'over_under'));
        render(<TradeShortcuts />);
        fireEvent.click(screen.getByRole('button', { name: '9' }));
        expect(screen.getByRole('button', { name: 'Over 9' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Under 9' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: '0' }));
        expect(screen.getByRole('button', { name: 'Under 0' })).toBeDisabled();
    });

    it('shows an error and stays on the page when the bot cannot be opened', async () => {
        open.mockRejectedValue(new Error('no workspace'));
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<TradeShortcuts />);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Odd' }));
        });
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not open');
        expect(dashboard.setActiveTab).not.toHaveBeenCalled();
    });
});
