import { act, render, screen } from '@testing-library/react';
import DigitForecast from '../digit-forecast';

type TOptions = {
    onTickHistory: (ticks: { epoch: number; quote: number }[], pip: number) => void;
    onTick: (tick: { epoch: number; quote: number }, all: unknown[], pip: number) => void;
};
let options: TOptions;
jest.mock('@/utils/deriv-websocket', () => ({
    DerivStream: jest.fn().mockImplementation((o: TOptions) => {
        options = o;
        return { start: jest.fn(), destroy: jest.fn() };
    }),
}));
jest.mock('@/external/bot-skeleton', () => ({ api_base: { pip_sizes: {} } }));

const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

const makeTicks = (n: number) => {
    const r = rng(3);
    let price = 2000;
    return Array.from({ length: n }, (_, i) => {
        price = Math.round((price + (r() - 0.5) * 2) * 100) / 100;
        return { epoch: 1_700_000_000 + i, quote: price };
    });
};

describe('DigitForecast', () => {
    it('shows forecasts for the four digit markets and keeps live score', () => {
        render(<DigitForecast />);
        expect(screen.getByText('Loading ticks…')).toBeInTheDocument();

        const ticks = makeTicks(1500);
        act(() => options.onTickHistory(ticks, 2));

        ['Even / Odd', 'Over / Under', 'Matches', 'Differs'].forEach(title =>
            expect(screen.getByText(title)).toBeInTheDocument()
        );
        expect(screen.getByText('Last candle')).toBeInTheDocument();
        expect(screen.getByText('No-edge baseline')).toBeInTheDocument();
        expect(screen.getAllByText('Live hits: counting…')).toHaveLength(4);

        act(() => options.onTick({ epoch: 1_700_001_500, quote: 2001.23 }, [], 2));
        expect(screen.getAllByText(/of last 1 \(fair/)).toHaveLength(4);
    });
});
