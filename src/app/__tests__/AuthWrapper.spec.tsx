import { URLUtils } from '@deriv-com/utils';
import { act, render, screen } from '@testing-library/react';
import { AuthWrapper } from '../AuthWrapper';

// eslint-disable-next-line react/display-name
jest.mock('../App', () => () => <div data-testid='app'>App</div>);
// eslint-disable-next-line react/display-name
jest.mock('@/components/loader/chunk-loader', () => () => <div data-testid='loader' />);
jest.mock('@/external/bot-skeleton/services/api/appId', () => ({ generateDerivApiInstance: jest.fn() }));
jest.mock('@deriv-com/translations', () => ({ localize: (text: string) => text }));
jest.mock('@deriv-com/utils', () => {
    const actual = jest.requireActual('@deriv-com/utils');
    return { ...actual, URLUtils: { ...actual.URLUtils, filterSearchParams: jest.fn() } };
});

const flush = () => act(async () => {});

describe('AuthWrapper', () => {
    const filter = URLUtils.filterSearchParams as jest.Mock;
    afterEach(() => {
        jest.restoreAllMocks();
        filter.mockClear();
    });

    it('signs in once, however often it renders again', async () => {
        const { rerender } = render(<AuthWrapper />);
        await flush();
        expect(screen.getByTestId('app')).toBeInTheDocument();
        const runs = filter.mock.calls.length;

        // Every render used to start the sign-in again (its login details were new arrays each time), and each run
        // renders again: right after a network drop that went round for ever and froze the page.
        for (let i = 0; i < 5; i++) {
            rerender(<AuthWrapper />);
            await flush();
        }
        expect(filter).toHaveBeenCalledTimes(runs);
    });

    it('runs the sign-in again when the connection comes back', async () => {
        const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
        render(<AuthWrapper />);
        await flush();
        const runs = filter.mock.calls.length;

        online.mockReturnValue(false);
        await act(async () => {
            window.dispatchEvent(new Event('offline'));
        });
        online.mockReturnValue(true);
        await act(async () => {
            window.dispatchEvent(new Event('online'));
        });
        expect(filter).toHaveBeenCalledTimes(runs + 2);
        expect(screen.getByTestId('app')).toBeInTheDocument();
    });
});
