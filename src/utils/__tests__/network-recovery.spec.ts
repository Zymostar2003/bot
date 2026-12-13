import { NETWORK_RESTORED_EVENT, onNetworkRestored, SETTLE_MS, startNetworkRecovery } from '../network-recovery';

const setOnline = (online: boolean) => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
};

describe('network recovery', () => {
    let stop: () => void = () => undefined;

    beforeEach(() => {
        jest.useFakeTimers();
        Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    });
    afterEach(() => {
        stop();
        jest.useRealTimers();
    });

    it('refreshes the page once the connection is back after a drop', () => {
        const reload = jest.fn();
        stop = startNetworkRecovery({ isBusy: () => false, reload });
        setOnline(false);
        setOnline(true);
        jest.advanceTimersByTime(SETTLE_MS - 1);
        expect(reload).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('does nothing on an online event without a drop', () => {
        const reload = jest.fn();
        stop = startNetworkRecovery({ isBusy: () => false, reload });
        setOnline(true);
        jest.advanceTimersByTime(SETTLE_MS);
        expect(reload).not.toHaveBeenCalled();
    });

    it('waits while the connection flaps', () => {
        const reload = jest.fn();
        stop = startNetworkRecovery({ isBusy: () => false, reload });
        setOnline(false);
        setOnline(true);
        jest.advanceTimersByTime(SETTLE_MS / 2);
        setOnline(false);
        jest.advanceTimersByTime(SETTLE_MS);
        expect(reload).not.toHaveBeenCalled();
        setOnline(true);
        jest.advanceTimersByTime(SETTLE_MS);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves the page alone while a bot runs and tells the tabs to reconnect', () => {
        const reload = jest.fn();
        const restored = jest.fn();
        const off = onNetworkRestored(restored);
        stop = startNetworkRecovery({ isBusy: () => true, reload });
        setOnline(false);
        setOnline(true);
        jest.advanceTimersByTime(SETTLE_MS);
        expect(reload).not.toHaveBeenCalled();
        expect(restored).toHaveBeenCalledTimes(1);
        off();
        expect(NETWORK_RESTORED_EVENT).toBe('app:network-restored');
    });
});
