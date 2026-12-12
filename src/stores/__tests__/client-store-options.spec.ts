import { optionsBotToken, setOptionsSession } from '@/external/bot-skeleton/services/api/options-session';
import ClientStore from '../client-store';

describe('ClientStore with the new Deriv login', () => {
    afterEach(() => {
        setOptionsSession(null);
        localStorage.clear();
    });

    it("gives the bot a marker for the header's account, never a token", () => {
        const client = new ClientStore();
        setOptionsSession({
            account_id: 'DOT90001',
            currency: 'USD',
            is_virtual: true,
            balance: 10000,
            getSocketUrl: () => Promise.resolve('wss://example'),
        });
        client.setLoginId('DOT90001');
        expect(client.getToken()).toBe(optionsBotToken('DOT90001'));
        expect(client.getToken()).toBe('options:DOT90001');
        expect(client.getCurrency()).toBe('USD');
    });

    it('keeps reading the legacy login when no new-login account is set', () => {
        const client = new ClientStore();
        localStorage.setItem('accountsList', JSON.stringify({ CR1: 'legacy-token' }));
        localStorage.setItem('clientAccounts', JSON.stringify({ CR1: { currency: 'EUR' } }));
        client.setLoginId('CR1');
        expect(client.getToken()).toBe('legacy-token');
        expect(client.getCurrency()).toBe('EUR');
    });
});
