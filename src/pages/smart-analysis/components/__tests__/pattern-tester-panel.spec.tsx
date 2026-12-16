import { observable } from 'mobx';
import { fetchLongHistory } from '@/utils/deriv-websocket';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PatternTesterPanel from '../pattern-tester-panel';

jest.mock('@/utils/deriv-websocket', () => ({ fetchLongHistory: jest.fn() }));

const smart_analysis = observable({
    symbol: '1HZ100V',
    _stream_pip_size: 2,
    available_symbols: [{ symbol: '1HZ100V', display_name: 'Volatility 100 (1s) Index', pip: 0.01 }],
});
jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ smart_analysis }) }));

const fetchHistory = fetchLongHistory as jest.Mock;

// A seeded random walk with 2 decimals: digits carry no pattern.
const randomTicks = (n: number) => {
    let seed = 3;
    let quote = 1000;
    return Array.from({ length: n }, (_, epoch) => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        quote = Math.round((quote + (seed / 4294967296 - 0.5) * 2) * 100) / 100;
        return { epoch, quote };
    });
};

describe('PatternTesterPanel', () => {
    it('loads the market history, tests it and shows the verdict with every pattern', async () => {
        fetchHistory.mockResolvedValue({ ticks: randomTicks(20000), pip_size: 2 });
        render(<PatternTesterPanel />);

        fireEvent.click(screen.getByRole('button', { name: /^Test / }));

        expect(await screen.findByText('No pattern beat chance on unseen ticks')).toBeInTheDocument();
        expect(fetchHistory).toHaveBeenCalledWith('1HZ100V', 40000, expect.anything());
        expect(screen.getByRole('columnheader', { name: 'Recheck' })).toBeInTheDocument();
        expect(screen.getAllByRole('row').length).toBeGreaterThan(5);
    });

    it('says so when too little history came in', async () => {
        fetchHistory.mockResolvedValue({ ticks: randomTicks(50), pip_size: 2 });
        render(<PatternTesterPanel />);

        fireEvent.click(screen.getByRole('button', { name: /^Test / }));

        await waitFor(() =>
            expect(
                screen.getByText('Not enough history came in. Check the connection and try again.')
            ).toBeInTheDocument()
        );
    });
});
