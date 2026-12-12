/**
 * @jest-environment node
 */
import { exchangeCode } from '../exchange-code';

const env = { DERIV_OAUTH_CLIENT_ID: 'client-abc', DERIV_OAUTH_REDIRECT_URI: 'https://bot.example.com/oauth/callback' };
const post = (body: unknown, origin = 'https://bot.example.com') =>
    new Request('https://bot.example.com/api/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify(body),
    });

describe('exchangeCode', () => {
    const fetch_spy = jest.fn();
    beforeEach(() => {
        fetch_spy.mockReset();
        global.fetch = fetch_spy;
    });

    it('refuses another origin or missing fields', async () => {
        expect((await exchangeCode(post({ code: 'c', code_verifier: 'v' }, 'https://evil.example'), {})).status).toBe(
            403
        );
        expect((await exchangeCode(post({ code: 'c', code_verifier: 'v' }, 'https://evil.example'), env)).status).toBe(
            403
        );
        expect((await exchangeCode(post({ code: 'c' }), env)).status).toBe(400);
        expect(fetch_spy).not.toHaveBeenCalled();
    });

    it('forwards to Deriv with the configured client_id and redirect_uri, and is never cached', async () => {
        fetch_spy.mockResolvedValue(
            new Response(JSON.stringify({ access_token: 'ory_at_test', expires_in: 3600, token_type: 'Bearer' }))
        );
        const response = await exchangeCode(
            post({ code: 'the-code', code_verifier: 'the-verifier', redirect_uri: 'https://evil.example/cb' }),
            env
        );

        const [url, init] = fetch_spy.mock.calls[0];
        expect(url).toBe('https://auth.deriv.com/oauth2/token');
        const sent = new URLSearchParams(init.body);
        expect(Object.fromEntries(sent)).toEqual({
            grant_type: 'authorization_code',
            client_id: 'client-abc',
            code: 'the-code',
            code_verifier: 'the-verifier',
            redirect_uri: 'https://bot.example.com/oauth/callback',
        });
        expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(await response.json()).toEqual({ access_token: 'ory_at_test', expires_in: 3600, token_type: 'Bearer' });
    });

    it("defaults to the site app id and to this host's own callback", async () => {
        fetch_spy.mockResolvedValue(new Response(JSON.stringify({ access_token: 'ory_at_test' })));
        const response = await exchangeCode(post({ code: 'c', code_verifier: 'v' }), {});
        const sent = new URLSearchParams(fetch_spy.mock.calls[0][1].body);
        expect(sent.get('client_id')).toBe('33ZkuVv54FLEmaUKYCKKm');
        expect(sent.get('redirect_uri')).toBe('https://bot.example.com/oauth/callback');
        expect(response.status).toBe(200);
    });

    it('passes through only the OAuth error fields', async () => {
        fetch_spy.mockResolvedValue(
            new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Code expired', debug: 'x' }), {
                status: 400,
            })
        );
        const response = await exchangeCode(post({ code: 'c', code_verifier: 'v' }), env);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
            error: 'invalid_grant',
            error_description: 'Code expired',
            upstream_status: 400,
        });
    });
});
