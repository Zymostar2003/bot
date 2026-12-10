import { buildProposalParams, getBarrierRange, isStakeValid, STAKE_LIMITS } from '../contract-config';
import { manual_trader_store as store } from '../manual-trader-store';
import * as auth from '../options-auth';

jest.mock('@/components/shared', () => ({ getAppId: () => '1089' }));

const params = buildProposalParams({
    stake: 1,
    contract_type: 'DIGITEVEN',
    currency: 'USD',
    duration: 5,
    duration_unit: 't',
    symbol: '1HZ10V',
    barrier: 5,
});

describe('contract-config', () => {
    it('caps stake at the visible maximum', () => {
        expect(isStakeValid(STAKE_LIMITS.MAX)).toBe(true);
        expect(isStakeValid(STAKE_LIMITS.MAX + 0.01)).toBe(false);
        expect(isStakeValid(0.1)).toBe(false);
        expect(isStakeValid(NaN)).toBe(false);
    });

    it('sends the digit barrier only for Over/Under, as a string', () => {
        expect(params).not.toHaveProperty('barrier');
        expect(params.underlying_symbol).toBe('1HZ10V');
        const over = buildProposalParams({
            ...params,
            stake: 1,
            symbol: 'R_10',
            barrier: 3,
            contract_type: 'DIGITOVER',
        });
        expect(over.barrier).toBe('3');
    });

    it('excludes barriers that can never win', () => {
        expect(getBarrierRange('DIGITOVER')).toEqual({ min: 0, max: 8 });
        expect(getBarrierRange('DIGITUNDER')).toEqual({ min: 1, max: 9 });
    });
});

describe('manual trader safety', () => {
    const otp = jest.spyOn(auth, 'getTradingSocketUrl');

    beforeEach(() => otp.mockReset());

    it('defaults to demo and needs confirmation before real', () => {
        expect(store.account_type).toBe('demo');
        store.setAccountType('real');
        expect(store.needs_real_confirmation).toBe(true);
        store.setAccountType('demo');
    });

    it('does not buy without a trading account', async () => {
        await store.buy(params, 1);
        expect(otp).not.toHaveBeenCalled();
        expect(store.status).toBe('idle');
    });

    it('never sends the generic 1089 app id and refuses without a token', async () => {
        const fetch_spy = jest.fn();
        global.fetch = fetch_spy;
        await expect(auth.getOptionsAccounts()).rejects.toThrow('Not signed in');
        expect(fetch_spy).not.toHaveBeenCalled();

        fetch_spy.mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
        auth.setOptionsAccessToken('test-value');
        await auth.getOptionsAccounts();
        const headers = fetch_spy.mock.calls[0][1].headers;
        expect(headers).not.toHaveProperty('Deriv-App-ID');
        auth.setOptionsAccessToken(null);
    });
});

describe('options token lifetime', () => {
    afterEach(() => jest.useRealTimers());

    it('drops the token shortly before it expires and says why', () => {
        jest.useFakeTimers();
        auth.setOptionsAccessToken('test-value', 3600);
        expect(auth.hasOptionsAccessToken()).toBe(true);
        jest.advanceTimersByTime(3600 * 1000 - 60 * 1000);
        expect(auth.hasOptionsAccessToken()).toBe(false);
        expect(auth.getSignedOutReason()).toMatch(/expired/);
    });

    it('a manual logout has no reason message', () => {
        auth.setOptionsAccessToken('test-value', 3600);
        auth.setOptionsAccessToken(null);
        expect(auth.getSignedOutReason()).toBe('');
    });

    it('defaults to demo after a new login', () => {
        store.setAccountType('real');
        auth.setOptionsAccessToken('test-value');
        expect(store.account_type).toBe('demo');
        auth.setOptionsAccessToken(null);
    });
});
