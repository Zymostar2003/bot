import CopyTradingStore from '@/stores/copy-trading-store';
import { act, render, screen } from '@testing-library/react';
import CopyTrading from '../copy-trading';

const mockSend = jest.fn();
const mockApiBase = {
    options_account_id: '',
    api: { send: (...args: unknown[]) => mockSend(...args) },
};
let mockSession: { account_id: string } | null = null;
let mockApiState = { connectionStatus: 'opened', isAuthorized: false, isAuthorizing: false };
let mockStores: { copy_trading: CopyTradingStore; client: { is_logged_in: boolean; loginid: string } };

// A getter: the page and the store are imported (and this factory run) before mockApiBase is set.
jest.mock('@/external/bot-skeleton', () => ({
    get api_base() {
        return mockApiBase;
    },
}));
jest.mock('@/external/bot-skeleton/services/api/appId', () => ({
    isLegacyServerConfigured: () => false,
    V2GetActiveToken: () => null,
}));
jest.mock('@/external/bot-skeleton/services/api/options-session', () => ({
    getOptionsSession: () => mockSession,
}));
jest.mock('@/hooks/useApiBase', () => ({ useApiBase: () => mockApiState }));
jest.mock('@/hooks/useStore', () => ({ useStore: () => mockStores }));
jest.mock('react-toastify', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('../components/copy-trading-confirm-dialog', () => () => null);

const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

const respond = (request: Record<string, unknown>) => {
    if (request.get_settings) return Promise.resolve({ get_settings: { allow_copiers: 0 } });
    if (request.api_token) return Promise.resolve({ api_token: { tokens: [] } });
    if (request.copytrading_list) return Promise.resolve({ copytrading_list: { copiers: [], traders: [] } });
    return Promise.resolve({});
};

// The new Deriv login with the Real account picked in the header.
const logIn = ({ socket_ready }: { socket_ready: boolean }) => {
    mockSession = { account_id: 'CR900001' };
    mockStores.client.is_logged_in = true;
    mockStores.client.loginid = 'CR900001';
    mockApiBase.options_account_id = socket_ready ? 'CR900001' : '';
};

describe('Copy Trading page', () => {
    beforeEach(() => {
        mockSend.mockReset();
        mockSend.mockImplementation(respond);
        mockSession = null;
        mockApiBase.options_account_id = '';
        mockApiState = { connectionStatus: 'opened', isAuthorized: false, isAuthorizing: false };
        const client = { is_logged_in: false, loginid: '', is_virtual: false, currency: 'USD' };
        mockStores = {
            client,
            copy_trading: new CopyTradingStore({ client } as unknown as ConstructorParameters<
                typeof CopyTradingStore
            >[0]),
        };
    });

    it('asks a logged-out visitor to log in and sends nothing', async () => {
        render(<CopyTrading />);
        await flush();
        expect(screen.getByTestId('dt_copy_trading_banner')).toHaveTextContent('Log in to use copy trading');
        expect(mockSend).not.toHaveBeenCalled();
    });

    it("waits for the account's own socket before asking Deriv anything", async () => {
        logIn({ socket_ready: false });
        render(<CopyTrading />);
        await flush();
        expect(screen.getByTestId('dt_copy_trading_banner')).toHaveTextContent('Connecting to your account');
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('works over the new login once its account socket is open', async () => {
        logIn({ socket_ready: true });
        render(<CopyTrading />);
        await flush();
        expect(screen.queryByTestId('dt_copy_trading_banner')).not.toBeInTheDocument();
        expect(mockSend).toHaveBeenCalledWith({ get_settings: 1 });
        expect(mockSend).toHaveBeenCalledWith({ copytrading_list: 1 });
        expect(screen.getByRole('switch')).toBeEnabled();
        expect(screen.getByLabelText("Trader's read-only token")).toBeEnabled();
    });

    it("says plainly when Deriv doesn't offer copy trading on that connection", async () => {
        mockSend.mockImplementation(() => Promise.reject({ error: { code: 'UnknownMethod', message: 'x' } }));
        logIn({ socket_ready: true });
        render(<CopyTrading />);
        await flush();
        expect(screen.getByTestId('dt_copy_trading_banner')).toHaveTextContent(
            "Deriv doesn't offer copy trading on your login yet"
        );
        expect(screen.getByRole('switch')).toBeDisabled();
        expect(screen.getByLabelText("Trader's read-only token")).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Start copying' })).toBeDisabled();
    });
});
