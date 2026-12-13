import { toast } from 'react-toastify';
import CopyTradingStore, { NOT_OFFERED_MESSAGE } from '../copy-trading-store';

const mockSend = jest.fn();

jest.mock('@/external/bot-skeleton', () => ({
    api_base: { api: { send: (...args: unknown[]) => mockSend(...args) } },
}));

jest.mock('react-toastify', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const makeStore = (is_virtual = false) =>
    new CopyTradingStore({ client: { is_virtual } } as unknown as ConstructorParameters<typeof CopyTradingStore>[0]);

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const respond = (request: Record<string, unknown>) => {
    if (request.get_settings) return Promise.resolve({ get_settings: { allow_copiers: 1 } });
    if (request.api_token && request.new_token)
        return Promise.resolve({
            api_token: { new_token: 1, tokens: [{ token: 'READ1234TOKEN', scopes: ['read'], display_name: 'x' }] },
        });
    if (request.api_token)
        return Promise.resolve({
            api_token: {
                tokens: [
                    { token: 'ADMINTOKEN0001', scopes: ['read', 'trade', 'admin'] },
                    { token: 'READONLYTOKEN1', scopes: ['read'] },
                ],
            },
        });
    if (request.copytrading_list)
        return Promise.resolve({ copytrading_list: { copiers: [{ loginid: 'CR2' }], traders: [] } });
    if (request.copy_start) return Promise.resolve({ copy_start: 1 });
    if (request.copytrading_statistics) return Promise.reject({ error: { message: 'Trader does not allow copy.' } });
    return Promise.resolve({});
};

describe('CopyTradingStore', () => {
    beforeEach(() => {
        mockSend.mockReset();
        mockSend.mockImplementation(respond);
        localStorage.clear();
        (toast.error as jest.Mock).mockClear();
    });

    it('sends nothing while logged out or without account access', async () => {
        const store = makeStore();
        store.setStatus('logged_out');
        store.setStatus('unavailable');
        store.requestStartCopy();
        store.createReadToken();
        await flush();
        expect(mockSend).not.toHaveBeenCalled();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('loads settings, read-only tokens and the copy list once ready', async () => {
        const store = makeStore();
        store.setStatus('ready');
        await flush();
        expect(store.allow_copiers).toBe(true);
        expect(store.share_token).toBe('READONLYTOKEN1');
        expect(store.copiers).toEqual([{ loginid: 'CR2' }]);
        expect(store.load_error).toBeNull();
    });

    it('never offers a token that can trade for sharing', async () => {
        mockSend.mockImplementation(request =>
            request.api_token && !request.new_token
                ? Promise.resolve({ api_token: { tokens: [{ token: 'ADMINTOKEN0001', scopes: ['admin'] }] } })
                : respond(request)
        );
        const store = makeStore();
        store.setStatus('ready');
        await flush();
        expect(store.share_token).toBeNull();
        await store.createReadToken();
        expect(mockSend).toHaveBeenCalledWith({ api_token: 1, new_token: 'CopyTrading', new_token_scopes: ['read'] });
        expect(store.share_token).toBe('READ1234TOKEN');
    });

    it('starts copying with the stake limits only after confirmation', async () => {
        const store = makeStore();
        store.setStatus('ready');
        await flush();
        mockSend.mockClear();

        store.setTraderToken('TRADERTOKEN1');
        store.setMinStake('1');
        store.setMaxStake('20');
        store.requestStartCopy();
        expect(store.is_confirm_open).toBe(true);
        expect(mockSend).not.toHaveBeenCalled();

        await store.confirmStartCopy();
        expect(mockSend).toHaveBeenCalledWith({ copy_start: 'TRADERTOKEN1', min_trade_stake: 1, max_trade_stake: 20 });
        expect(store.since_map.TRADERTOKEN1).toBeDefined();
        expect(store.trader_token).toBe('');
    });

    it('shows the reason a form is rejected instead of opening the confirm step', () => {
        const store = makeStore();
        store.setStatus('ready');
        store.setTraderToken('TOK');
        store.setMinStake('5');
        store.setMaxStake('1');
        store.requestStartCopy();
        expect(store.is_confirm_open).toBe(false);
        expect(store.form_error).toMatch(/minimum stake/i);
    });

    it("shows the API's own message when stats are refused", async () => {
        const store = makeStore();
        store.setStatus('ready');
        store.setTraderId('cr1234567');
        await store.previewStats();
        expect(mockSend).toHaveBeenCalledWith({ copytrading_statistics: 1, trader_id: 'CR1234567' });
        expect(store.stats_error).toBe('Trader does not allow copy.');
    });

    describe('on a connection that does not offer copy trading', () => {
        const unknownMethod = () => Promise.reject({ error: { code: 'UnknownMethod', message: 'Unknown method' } });

        it('says so instead of showing raw errors', async () => {
            mockSend.mockImplementation(unknownMethod);
            const store = makeStore();
            store.setStatus('ready');
            await flush();
            expect(store.is_not_offered).toBe(true);
            expect(store.isOffered('get_settings')).toBe(false);
            expect(store.isOffered('api_token')).toBe(false);
            expect(store.load_error).toBeNull();
        });

        it('keeps what works when only some calls are missing', async () => {
            mockSend.mockImplementation(request => (request.api_token ? unknownMethod() : respond(request)));
            const store = makeStore();
            store.setStatus('ready');
            await flush();
            expect(store.is_not_offered).toBe(false);
            expect(store.isOffered('api_token')).toBe(false);
            expect(store.allow_copiers).toBe(true);
            expect(store.copiers).toEqual([{ loginid: 'CR2' }]);
            expect(store.load_error).toBeNull();
        });

        it('explains a refused action plainly', async () => {
            const store = makeStore();
            store.setStatus('ready');
            await flush();
            mockSend.mockImplementation(unknownMethod);
            store.setTraderToken('TRADERTOKEN1');
            store.requestStartCopy();
            await store.confirmStartCopy();
            expect(toast.error).toHaveBeenCalledWith(NOT_OFFERED_MESSAGE);
            expect(store.isOffered('copy_start')).toBe(false);
        });

        it('asks again on refresh and forgets the answer when the account changes', async () => {
            mockSend.mockImplementation(unknownMethod);
            const store = makeStore();
            store.setStatus('ready');
            await flush();
            expect(store.is_not_offered).toBe(true);

            mockSend.mockImplementation(respond);
            store.init();
            await flush();
            expect(store.is_not_offered).toBe(false);
            expect(store.copiers).toEqual([{ loginid: 'CR2' }]);

            mockSend.mockImplementation(unknownMethod);
            store.init();
            await flush();
            store.setStatus('connecting');
            expect(store.unsupported_calls).toEqual([]);
        });
    });

    it('clears account data when the connection goes away', async () => {
        const store = makeStore();
        store.setStatus('ready');
        await flush();
        store.setStatus('logged_out');
        expect(store.copiers).toEqual([]);
        expect(store.read_tokens).toEqual([]);
        expect(store.allow_copiers).toBeNull();
    });
});
