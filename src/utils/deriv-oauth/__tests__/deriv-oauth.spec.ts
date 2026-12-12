/**
 * @jest-environment node
 */
import { completeOAuthLogin, exchangeErrorText, OAuthError } from '../deriv-oauth';
import { createCodeChallenge, createCodeVerifier } from '../pkce';

// Minimal sessionStorage for the node environment (Web Crypto is native there).
const store = new Map<string, string>();
Object.assign(global, {
    sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
    },
});

const setPending = (state: string, created_at = Date.now()) =>
    sessionStorage.setItem(
        'deriv_oauth_pending',
        JSON.stringify({ state, code_verifier: 'verifier-1', return_to: '/#manual_trader', created_at })
    );

describe('pkce', () => {
    it('matches the RFC 7636 S256 example', async () => {
        expect(await createCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
            'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
        );
    });

    it('creates URL-safe 43-character verifiers', () => {
        const verifier = createCodeVerifier();
        expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(createCodeVerifier()).not.toBe(verifier);
    });
});

describe('completeOAuthLogin', () => {
    const fetch_spy = jest.fn();
    beforeEach(() => {
        store.clear();
        fetch_spy.mockReset();
        global.fetch = fetch_spy;
    });

    it('rejects a mismatched state without calling the server', async () => {
        setPending('expected-state');
        await expect(completeOAuthLogin('?code=abc&state=other-state')).rejects.toBeInstanceOf(OAuthError);
        expect(fetch_spy).not.toHaveBeenCalled();
    });

    it('rejects an expired pending login and a reused callback', async () => {
        setPending('s1', Date.now() - 11 * 60 * 1000);
        await expect(completeOAuthLogin('?code=abc&state=s1')).rejects.toThrow('expired');
        await expect(completeOAuthLogin('?code=abc&state=s1')).rejects.toThrow('expired');
    });

    it('reports a cancelled login', async () => {
        setPending('s1');
        await expect(completeOAuthLogin('?error=access_denied&state=s1')).rejects.toThrow('cancelled');
    });

    it('exchanges the code through the same-origin server endpoint', async () => {
        setPending('s1');
        fetch_spy.mockResolvedValue({ ok: true, json: async () => ({ access_token: 'ory_at_x', expires_in: 60 }) });
        const result = await completeOAuthLogin('?code=abc&state=s1');

        expect(result).toEqual({ access_token: 'ory_at_x', expires_in: 60, return_to: '/#manual_trader' });
        const [url, init] = fetch_spy.mock.calls[0];
        expect(url).toBe('/api/oauth/token');
        expect(JSON.parse(init.body)).toEqual({ code: 'abc', code_verifier: 'verifier-1' });
        expect(sessionStorage.getItem('deriv_oauth_pending')).toBeNull();
    });
});

describe('exchangeErrorText', () => {
    it('names the reason and status of a failed exchange', () => {
        expect(exchangeErrorText(404, null)).toBe(
            'The login service did not answer (HTTP 404). Please try again later.'
        );
        expect(exchangeErrorText(403, { error: 'forbidden_origin' })).toContain('forbidden_origin');
        expect(exchangeErrorText(403, { error: 'token_exchange_failed', upstream_status: 403 })).toBe(
            'Login failed (token_exchange_failed, HTTP 403, Deriv HTTP 403). Please try again.'
        );
        expect(
            exchangeErrorText(400, { error: 'invalid_grant', error_description: 'Code expired', upstream_status: 400 })
        ).toBe('Code expired (invalid_grant, HTTP 400, Deriv HTTP 400)');
    });
});
