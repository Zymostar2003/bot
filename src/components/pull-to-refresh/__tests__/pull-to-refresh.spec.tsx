import { setNetworkBusyCheck } from '@/utils/network-recovery';
import { act, render, screen } from '@testing-library/react';
import PullToRefresh, { PULL_THRESHOLD } from '..';

const touch = (type: string, target: Element, y: number, x = 100) => {
    const event = new Event(type, { bubbles: true }) as Event & { touches: { clientX: number; clientY: number }[] };
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] });
    act(() => {
        target.dispatchEvent(event);
    });
};

const pull = (target: Element, distance: number, x_drift = 0) => {
    touch('touchstart', target, 100);
    touch('touchmove', target, 100 + distance, 100 + x_drift);
};

describe('PullToRefresh', () => {
    let panel: HTMLDivElement;
    let online: jest.Mock<Promise<boolean>, []>;
    beforeEach(() => {
        panel = document.createElement('div');
        document.body.appendChild(panel);
        setNetworkBusyCheck(() => false);
        online = jest.fn(() => Promise.resolve(true));
    });
    afterEach(() => panel.remove());

    it('refreshes after a long enough slide down from the top', async () => {
        const reload = jest.fn();
        render(<PullToRefresh reload={reload} isOnline={online} />);
        pull(panel, PULL_THRESHOLD / 0.6 + 10);
        expect(screen.getByRole('status')).toHaveTextContent('Release to refresh');
        touch('touchend', panel, 0);
        expect(screen.getByRole('status')).toHaveTextContent('Checking the connection');
        await act(async () => undefined);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('keeps the page while offline (a refresh would only show the offline screen) and says so', async () => {
        online.mockResolvedValue(false);
        const reload = jest.fn();
        render(<PullToRefresh reload={reload} isOnline={online} />);
        pull(panel, 300);
        touch('touchend', panel, 0);
        await act(async () => undefined);
        expect(reload).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('No internet yet');
        // Back online: the next pull refreshes.
        online.mockResolvedValue(true);
        pull(panel, 300);
        touch('touchend', panel, 0);
        await act(async () => undefined);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does nothing for a short slide, a sideways swipe or a scrolled panel', () => {
        const reload = jest.fn();
        render(<PullToRefresh reload={reload} isOnline={online} />);
        pull(panel, 40);
        expect(screen.getByRole('status')).toHaveTextContent('Pull down to refresh');
        touch('touchend', panel, 0);

        pull(panel, 200, 400);
        touch('touchend', panel, 0);

        const list = document.createElement('div');
        panel.appendChild(list);
        panel.scrollTop = 50;
        pull(list, 300);
        touch('touchend', list, 0);
        expect(reload).not.toHaveBeenCalled();
    });

    it('leaves the bot workspace and charts alone', () => {
        const reload = jest.fn();
        render(<PullToRefresh reload={reload} isOnline={online} />);
        const workspace = document.createElement('div');
        workspace.className = 'injectionDiv';
        panel.appendChild(workspace);
        pull(workspace, 300);
        touch('touchend', workspace, 0);
        expect(reload).not.toHaveBeenCalled();
    });

    it('does not refresh while a bot runs, and says why', () => {
        setNetworkBusyCheck(() => true);
        const reload = jest.fn();
        render(<PullToRefresh reload={reload} isOnline={online} />);
        pull(panel, 300);
        touch('touchend', panel, 0);
        expect(reload).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('Stop the bot first to refresh the page');
    });
});
