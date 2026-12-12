import { render, screen } from '@testing-library/react';
import TradingViewComponent, { getTradingViewUrl } from '../trading-view';

let mock_dark = false;
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ ui: { is_dark_mode_on: mock_dark } }),
}));

describe('TradingViewComponent', () => {
    it('builds the chart URL with the theme', () => {
        expect(getTradingViewUrl(true)).toBe('https://charts.deriv.com/deriv?hide-signup=true&theme=dark');
        expect(getTradingViewUrl(false)).toBe('https://charts.deriv.com/deriv?hide-signup=true&theme=light');
    });

    it('opens the chart in dark mode when the app is dark', () => {
        mock_dark = true;
        render(<TradingViewComponent />);
        expect(screen.getByTitle('TradingView')).toHaveAttribute('src', getTradingViewUrl(true));
    });

    it('opens the chart in light mode when the app is light', () => {
        mock_dark = false;
        render(<TradingViewComponent />);
        expect(screen.getByTitle('TradingView')).toHaveAttribute('src', getTradingViewUrl(false));
    });
});
