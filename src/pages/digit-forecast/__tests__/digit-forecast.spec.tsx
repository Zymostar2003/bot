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
    it('locks the forecast for a whole run, scores it, then analyses again', () => {
        render(<DigitForecast />);
        expect(screen.getByText('Loading ticks…')).toBeInTheDocument();

        const ticks = makeTicks(1500);
        act(() => options.onTickHistory(ticks, 2));

        ['Even / Odd', 'Over / Under', 'Matches', 'Differs'].forEach(title =>
            expect(screen.getByText(title)).toBeInTheDocument()
        );
        expect(screen.getByText('Forecast locked for the next 15 trades')).toBeInTheDocument();
        expect(screen.getByText('Last candle')).toBeInTheDocument();
        expect(screen.getByText('No-edge baseline')).toBeInTheDocument();
        expect(screen.getAllByText('Past runs: none yet')).toHaveLength(4);

        const labels = () =>
            Array.from(document.querySelectorAll('.digit-forecast-pick__label, .digit-forecast-pick__lean')).map(
                e => e.textContent
            );
        expect(labels().length).toBeGreaterThanOrEqual(4);
        const locked_labels = labels();
        let price = ticks[ticks.length - 1].quote;
        const tick = (i: number) => {
            price = Math.round((price + ((i * 37) % 11) / 10 - 0.5) * 100) / 100;
            act(() => options.onTick({ epoch: 1_700_001_500 + i, quote: price }, [], 2));
        };

        for (let i = 0; i < 14; i++) tick(i);
        // Still the same forecast mid-run: no flicker.
        expect(labels()).toEqual(locked_labels);
        expect(screen.getByText(/^1 left/)).toBeInTheDocument();

        tick(14);
        // Run finished: recorded, and a fresh forecast is locked for the next run.
        expect(screen.getAllByText('Past 1 runs:', { exact: false })).toHaveLength(4);
        expect(screen.getByText(/^15 left/)).toBeInTheDocument();
    });
});
