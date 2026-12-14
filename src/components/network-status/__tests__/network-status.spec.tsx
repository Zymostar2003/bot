import { BehaviorSubject } from 'rxjs';
import { BLIP_MS, CLOSED_GRACE_MS, POLL_MS, startNetworkRecovery, VERIFY_MS } from '@/utils/network-recovery';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NetworkStatus, { BACK_ONLINE_MS } from '..';

let is_running = false;
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ run_panel: { is_stop_button_visible: is_running } }),
}));

describe('NetworkStatus', () => {
    const reload = jest.fn();
    let stop: () => void = () => undefined;
    let net = { up: true };
    let socket = new BehaviorSubject('opened');

    beforeAll(() => {
        Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    });
    beforeEach(() => {
        jest.useFakeTimers();
        window.sessionStorage.clear();
        reload.mockClear();
        is_running = false;
        net = { up: true };
        socket = new BehaviorSubject('opened');
    });
    afterEach(() => {
        act(() => stop());
        jest.useRealTimers();
    });

    const startWatchdog = () => {
        stop = startNetworkRecovery({
            isBusy: () => is_running,
            heartbeat: () => Promise.resolve(net.up),
            reload: jest.fn(),
            connection_status: socket,
        });
    };

    const dropConnection = async () => {
        net.up = false;
        await act(async () => {
            socket.next('closed');
            window.dispatchEvent(new Event('offline'));
        });
    };

    it('shows nothing while online', () => {
        startWatchdog();
        const { container } = render(<NetworkStatus />);
        expect(container).toBeEmptyDOMElement();
    });

    it('says the page refreshes by itself once the connection is back', async () => {
        startWatchdog();
        render(<NetworkStatus />);
        await dropConnection();
        expect(screen.getByRole('status')).toHaveTextContent('The page refreshes by itself once it is back.');
    });

    it('sits just below the tab bar, so the tabs stay reachable', async () => {
        const tab_bar = document.createElement('ul');
        tab_bar.className = 'dc-tabs__list--main__tabs';
        tab_bar.getBoundingClientRect = () => ({ bottom: 96 }) as DOMRect;
        document.body.appendChild(tab_bar);
        startWatchdog();
        render(<NetworkStatus />);
        await dropConnection();
        expect(screen.getByRole('status')).toHaveStyle({ top: '104px' });
        tab_bar.remove();
    });

    it('says the page refreshes in a moment when it came back too soon after the last refresh', async () => {
        startWatchdog();
        render(<NetworkStatus />);
        const dropAndReturn = async () => {
            await dropConnection();
            net.up = true;
            await act(async () => {
                await jest.advanceTimersByTimeAsync(POLL_MS * 2);
            });
            // The market socket stays down, so renewing in place fails and the page needs refreshing.
            await act(async () => {
                await jest.advanceTimersByTimeAsync(VERIFY_MS);
            });
        };
        await dropAndReturn();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        await dropAndReturn();
        expect(screen.getByRole('status')).toHaveTextContent("You're back online. The page refreshes in a moment.");
        expect(screen.getByRole('button', { name: 'Refresh now' })).toBeInTheDocument();
    });

    it('offers the held-back refresh when the connection came back during a bot run', async () => {
        is_running = true;
        startWatchdog();
        render(<NetworkStatus />);
        await dropConnection();
        expect(screen.getByRole('status')).toHaveTextContent('Waiting for it to come back');
        await act(async () => {
            await jest.advanceTimersByTimeAsync(BLIP_MS);
        });

        net.up = true;
        await act(async () => {
            await jest.advanceTimersByTimeAsync(POLL_MS * 2);
        });
        expect(screen.getByRole('status')).toHaveTextContent("You're back online.");

        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(confirm).toHaveBeenCalled();
        expect(reload).toHaveBeenCalledTimes(1);
        confirm.mockRestore();

        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('says it is reconnecting while the market socket stays closed, then briefly that it is back', async () => {
        let answer: (is_up: boolean) => void = () => undefined;
        stop = startNetworkRecovery({
            isBusy: () => false,
            heartbeat: () => new Promise<boolean>(resolve => (answer = resolve)),
            reload: jest.fn(),
            reconnect: jest.fn(),
            connection_status: socket,
        });
        render(<NetworkStatus />);
        act(() => socket.next('closed'));
        await act(async () => {
            jest.advanceTimersByTime(CLOSED_GRACE_MS);
        });
        expect(screen.getByRole('status')).toHaveTextContent('Connection interrupted. Reconnecting…');

        act(() => socket.next('opened'));
        await act(async () => answer(true));
        expect(screen.getByRole('status')).toHaveTextContent('Back online. Live data reconnected.');
        await act(async () => {
            jest.advanceTimersByTime(BACK_ONLINE_MS);
        });
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
});
