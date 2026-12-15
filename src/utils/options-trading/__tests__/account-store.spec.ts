const mockGetAccounts = jest.fn();
let mockHasToken = true;
jest.mock('../options-auth', () => ({
    getOptionsAccounts: () => mockGetAccounts(),
    getSignedOutReason: () => '',
    hasOptionsAccessToken: () => mockHasToken,
    onOptionsAuthChange: () => () => undefined,
}));

const ACCOUNT = { account_id: 'DOT1', currency: 'USD', account_type: 'demo', status: 'active', balance: 10 };
const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

const loadStore = () => {
    let store: typeof import('../account-store');
    jest.isolateModules(() => {
        store = require('../account-store'); // eslint-disable-line @typescript-eslint/no-var-requires
    });
    return store!;
};

describe('options account store: a failed accounts request', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockGetAccounts.mockReset();
        mockHasToken = true;
    });
    afterEach(() => jest.useRealTimers());

    it('is retried on a growing timer until it succeeds (the network settling after Wi-Fi returns)', async () => {
        mockGetAccounts
            .mockRejectedValueOnce(new Error('Failed to fetch'))
            .mockRejectedValueOnce(new Error('Failed to fetch'))
            .mockResolvedValue([ACCOUNT]);
        const { options_account_store: store, RETRY_MIN_MS } = loadStore();
        await flush();
        expect(store.account).toBeNull();
        expect(store.accounts_error).toBe('Failed to fetch');
        expect(mockGetAccounts).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(RETRY_MIN_MS);
        await flush();
        expect(mockGetAccounts).toHaveBeenCalledTimes(2);
        // The next wait doubles.
        jest.advanceTimersByTime(RETRY_MIN_MS);
        await flush();
        expect(mockGetAccounts).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(RETRY_MIN_MS);
        await flush();
        expect(mockGetAccounts).toHaveBeenCalledTimes(3);
        expect(store.account?.account_id).toBe('DOT1');
        expect(store.accounts_error).toBe('');

        // Loaded: no more requests.
        jest.advanceTimersByTime(60_000);
        expect(mockGetAccounts).toHaveBeenCalledTimes(3);
    });

    it('is retried at once when the browser says it is back online', async () => {
        mockGetAccounts.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue([ACCOUNT]);
        const { options_account_store: store } = loadStore();
        await flush();
        expect(store.account).toBeNull();
        window.dispatchEvent(new Event('online'));
        await flush();
        expect(mockGetAccounts).toHaveBeenCalledTimes(2);
        expect(store.account?.account_id).toBe('DOT1');
    });

    it('is not retried once the login is gone', async () => {
        mockGetAccounts.mockImplementation(async () => {
            mockHasToken = false; // a 401 drops the token
            throw new Error('Deriv rejected your session.');
        });
        const { options_account_store: store, RETRY_MAX_MS } = loadStore();
        store.has_token = false;
        await flush();
        jest.advanceTimersByTime(RETRY_MAX_MS * 3);
        expect(mockGetAccounts).toHaveBeenCalledTimes(1);
    });
});
