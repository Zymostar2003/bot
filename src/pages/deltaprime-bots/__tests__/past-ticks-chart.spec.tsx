import { fireEvent, render, screen } from '@testing-library/react';
import PastTicksChart, { roundTicks, tickLabel } from '../past-ticks-chart';

jest.mock('@deriv-com/translations', () => ({
    localize: (text: string, values?: Record<string, unknown>) =>
        text.replace(/{{(\w+)}}/g, (_: string, key: string) => String(values?.[key] ?? '')),
}));

describe('past-ticks chart', () => {
    it('steps the axis in round numbers that always include break-even', () => {
        expect(roundTicks(-92.98, 63)).toEqual([-100, -50, 0, 50, 100]);
        expect(roundTicks(0.4, 3.82)).toEqual([0, 1, 2, 3, 4]);
        expect(roundTicks(-7358.72, 120)).toEqual([-8000, -6000, -4000, -2000, 0, 2000]);
        expect(roundTicks(0, 0)).toEqual([0, 0.5]);
    });

    it('labels the axis with a sign, only the decimals its step needs, and K from 10,000', () => {
        expect(tickLabel(2000, 2000)).toBe('+2,000');
        expect(tickLabel(-8000, 2000)).toBe('\u22128,000');
        expect(tickLabel(0, 50)).toBe('0');
        expect(tickLabel(0.5, 0.5)).toBe('+0.5');
        expect(tickLabel(-0.25, 0.05)).toBe('\u22120.25');
        expect(tickLabel(-12500, 2500)).toBe('\u221212.5K');
        expect(tickLabel(20000, 10000)).toBe('+20K');
    });

    it('reads out the total after any trade with the arrow keys', () => {
        const curve = [
            { time: 1000, total: 0.4 },
            { time: 1100, total: -0.6 },
            { time: 1200, total: 1.31 },
        ];
        render(
            <PastTicksChart
                curve={curve}
                from={900}
                to={1300}
                format={value => value.toFixed(2)}
                clock={epoch => `t${epoch}`}
            />
        );
        const chart = screen.getByRole('group');
        expect(chart).toHaveAccessibleName('Total profit over the test, from 0 to 1.31; lowest -0.60.');
        fireEvent.focus(chart);
        expect(screen.getByText('1.31 after trade 3 at t1200')).toBeInTheDocument();
        fireEvent.keyDown(chart, { key: 'Home' });
        expect(screen.getByText('0.40 after trade 1 at t1000')).toBeInTheDocument();
        fireEvent.keyDown(chart, { key: 'ArrowRight' });
        expect(screen.getByText('-0.60 after trade 2 at t1100')).toBeInTheDocument();
    });
});
