// Server-side half of Deriv's OAuth 2.0 Authorization Code + PKCE flow, shared by the Vercel and
// Cloudflare Pages functions. Deriv's docs require the code -> token exchange to run on a backend
// ("Never perform the token exchange from the browser"), and their token endpoint sends no CORS headers.
//
// It only forwards the request: nothing is stored, and neither the code, the verifier nor the token is logged.
// Docs: https://developers.deriv.com/docs/intro/oauth/

import { DEFAULT_OAUTH_CLIENT_ID, OAUTH_CALLBACK_PATH } from '../../src/utils/deriv-oauth/client-id';

const TOKEN_URL = 'https://auth.deriv.com/oauth2/token';
const MAX_FIELD_LENGTH = 2048;

export type TOAuthServerEnv = {
    DERIV_OAUTH_CLIENT_ID?: string;
    DERIV_OAUTH_REDIRECT_URI?: string;
};

const json = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json',
            // The response carries an access token: never cache it anywhere.
            'Cache-Control': 'no-store',
            Pragma: 'no-cache',
        },
    });

const isField = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= MAX_FIELD_LENGTH;

export const exchangeCode = async (request: Request, env: TOAuthServerEnv): Promise<Response> => {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });

    const client_id = env.DERIV_OAUTH_CLIENT_ID || DEFAULT_OAUTH_CLIENT_ID;
    // Without a configured address, the callback is on the host that served this request (each Vercel
    // address works, as long as it is a Redirect URL in the Deriv dashboard). Never taken from the body.
    const redirect_uri = env.DERIV_OAUTH_REDIRECT_URI || `${new URL(request.url).origin}${OAUTH_CALLBACK_PATH}`;

    // Only this site's own pages may use the endpoint.
    const origin = request.headers.get('Origin');
    if (!origin || origin !== new URL(redirect_uri).origin) return json(403, { error: 'forbidden_origin' });

    let body: { code?: unknown; code_verifier?: unknown };
    try {
        body = await request.json();
    } catch {
        return json(400, { error: 'invalid_request' });
    }
    if (!isField(body.code) || !isField(body.code_verifier)) return json(400, { error: 'invalid_request' });

    let response: Response;
    try {
        response = await fetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id,
                code: body.code,
                code_verifier: body.code_verifier,
                // Must match the authorize request exactly, so it comes from config, not from the browser.
                redirect_uri,
            }),
        });
    } catch {
        return json(502, { error: 'token_endpoint_unreachable' });
    }

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof data.access_token !== 'string') {
        // Pass through only the OAuth error code/description, never the raw upstream body.
        return json(response.ok ? 502 : response.status, {
            error: typeof data.error === 'string' ? data.error : 'token_exchange_failed',
            error_description: typeof data.error_description === 'string' ? data.error_description : undefined,
            // Deriv's own status, so a refusal (e.g. a 403 page that isn't JSON) can be told apart.
            upstream_status: response.status,
        });
    }

    return json(200, {
        access_token: data.access_token,
        expires_in: Number(data.expires_in) || undefined,
        token_type: data.token_type,
    });
};
