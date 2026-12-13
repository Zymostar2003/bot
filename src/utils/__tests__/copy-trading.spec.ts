import {
    buildCopyStartRequest,
    getApiErrorMessage,
    getCopyTradingStatus,
    isLoginId,
    isReadOnlyToken,
    isUnsupportedCallError,
    maskToken,
} from '../copy-trading';

describe('getCopyTradingStatus', () => {
    it('is unavailable to a logged-in user whose login has no account connection', () => {
        expect(
            getCopyTradingStatus({
                has_account_connection: false,
                is_logged_in: true,
                is_authorizing: false,
                is_authorized: false,
            })
        ).toBe('unavailable');
    });

    it('asks a logged-out visitor to log in, whatever the connection', () => {
        [true, false].forEach(has_account_connection =>
            expect(
                getCopyTradingStatus({
                    has_account_connection,
                    is_logged_in: false,
                    is_authorizing: false,
                    is_authorized: false,
                })
            ).toBe('logged_out')
        );
    });

    it('is ready only with an authorized connection', () => {
        expect(
            getCopyTradingStatus({
                has_account_connection: true,
                is_logged_in: true,
                is_authorizing: false,
                is_authorized: true,
            })
        ).toBe('ready');
        expect(
            getCopyTradingStatus({
                has_account_connection: true,
                is_logged_in: true,
                is_authorizing: true,
                is_authorized: false,
            })
        ).toBe('connecting');
        expect(
            getCopyTradingStatus({
                has_account_connection: true,
                is_logged_in: true,
                is_authorizing: false,
                is_authorized: false,
            })
        ).toBe('unavailable');
    });
});

describe('isUnsupportedCallError', () => {
    it('recognises the answers for a call the connection does not offer', () => {
        expect(isUnsupportedCallError({ error: { code: 'UnknownMethod', message: 'Unknown method' } })).toBe(true);
        expect(
            isUnsupportedCallError({ error: { code: 'UnrecognisedRequest', message: 'Unrecognised request' } })
        ).toBe(true);
    });

    it('treats every other answer as a real one', () => {
        expect(isUnsupportedCallError({ error: { code: 'InvalidToken', message: 'Token is invalid.' } })).toBe(false);
        expect(isUnsupportedCallError({ error: { message: 'no code' } })).toBe(false);
        expect(isUnsupportedCallError(new Error('boom'))).toBe(false);
        expect(isUnsupportedCallError(undefined)).toBe(false);
    });
});

describe('getApiErrorMessage', () => {
    it('reads the message of a Deriv API error response', () => {
        expect(getApiErrorMessage({ error: { code: 'X', message: 'Token is invalid.' } }, 'fallback')).toBe(
            'Token is invalid.'
        );
    });

    it('reads a plain Error and falls back otherwise', () => {
        expect(getApiErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
        expect(getApiErrorMessage(undefined, 'fallback')).toBe('fallback');
    });
});

describe('isReadOnlyToken', () => {
    it('accepts only tokens whose single scope is read', () => {
        expect(isReadOnlyToken({ scopes: ['read'] })).toBe(true);
        expect(isReadOnlyToken({ scopes: ['read', 'trade'] })).toBe(false);
        expect(isReadOnlyToken({ scopes: ['admin'] })).toBe(false);
        expect(isReadOnlyToken({})).toBe(false);
    });
});

describe('maskToken and isLoginId', () => {
    it('masks the middle of a token', () => {
        expect(maskToken('abcd1234efgh5678')).toBe('abcd••••5678');
        expect(maskToken('short')).toBe('short');
    });

    it('recognises Deriv login IDs', () => {
        expect(isLoginId('CR1234567')).toBe(true);
        expect(isLoginId('vrtc90001')).toBe(true);
        expect(isLoginId('a1B2c3D4e5F6g7H')).toBe(false);
        expect(isLoginId('')).toBe(false);
    });
});

describe('buildCopyStartRequest', () => {
    const none = { min_stake: '', max_stake: '' };

    it('builds a request with just the token when no limits are set', () => {
        expect(buildCopyStartRequest('  tok123  ', none)).toEqual({ request: { copy_start: 'tok123' } });
    });

    it('adds the stake limits', () => {
        expect(buildCopyStartRequest('tok', { min_stake: '1', max_stake: '10.5' })).toEqual({
            request: { copy_start: 'tok', min_trade_stake: 1, max_trade_stake: 10.5 },
        });
    });

    it('rejects a missing or spaced token', () => {
        expect(buildCopyStartRequest(' ', none)).toHaveProperty('error');
        expect(buildCopyStartRequest('to k', none)).toHaveProperty('error');
    });

    it('rejects bad or crossed limits', () => {
        expect(buildCopyStartRequest('tok', { min_stake: '-1', max_stake: '' })).toHaveProperty('error');
        expect(buildCopyStartRequest('tok', { min_stake: '', max_stake: 'abc' })).toHaveProperty('error');
        expect(buildCopyStartRequest('tok', { min_stake: '5', max_stake: '2' })).toHaveProperty('error');
    });
});
