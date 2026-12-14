import { fetchWithTimeout } from '@/utils/fetch-with-timeout';
import { DEFAULT_OAUTH_CLIENT_ID, OAUTH_CALLBACK_PATH } from './client-id';
import { createCodeChallenge, createCodeVerifier, randomString } from './pkce';

// Login for Deriv's new options API: OAuth 2.0 Authorization Code + PKCE.
// Docs: https://developers.deriv.com/docs/intro/oauth/
//
// This runs alongside the legacy login (which Bot Builder still uses) and never touches its storage.
// - client_id is this site's Deriv app (client-id.ts); redirect_uri is this site's own /oauth/callback.
//   Both can be overridden at build time (DERIV_OAUTH_CLIENT_ID / DERIV_OAUTH_REDIRECT_URI).
// - The code -> token exchange happens server-side at /api/oauth/token, as Deriv requires.
// - The access token is handed to the caller and kept in memory only. The one-time PKCE verifier and state
//   must survive the redirect, so they sit in sessionStorage until the callback, then are removed.
// - Deriv issues no refresh tokens: on expiry or 401 the user logs in again.

const AUTHORIZE_URL = 'https://auth.deriv.com/oauth2/auth';
const TOKEN_EXCHANGE_PATH = '/api/oauth/token';
const PENDING_KEY = 'deriv_oauth_pending';
const PENDING_MAX_AGE_MS = 10 * 60 * 1000;
export const OAUTH_SCOPE = 'trade';

type TPending = { state: string; code_verifier: string; return_to: string; created_at: number };

export type TOAuthToken = { access_token: string; expires_in?: number };

export const getOAuthConfig = () => {
    const client_id = process.env.DERIV_OAUTH_CLIENT_ID || DEFAULT_OAUTH_CLIENT_ID;
    const redirect_uri =
        process.env.DERIV_OAUTH_REDIRECT_URI ||
        (typeof window !== 'undefined' ? `${window.location.origin}${OAUTH_CALLBACK_PATH}` : '');
    return { client_id, redirect_uri, is_configured: !!client_id && !!redirect_uri };
};

// Where the app returns after login, e.g. '/#dtrader'. Same-origin paths only.
const safeReturnPath = (return_to: string) =>
    return_to.startsWith('/') && !return_to.startsWith('//') ? return_to : '/';

export const startOAuthLogin = async (return_to = '/') => {
    const { client_id, redirect_uri, is_configured } = getOAuthConfig();
    if (!is_configured) throw new Error('The new Deriv login is not configured for this site yet.');

    const code_verifier = createCodeVerifier();
    const state = randomString(16);
    const pending: TPending = { state, code_verifier, return_to: safeReturnPath(return_to), created_at: Date.now() };
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));

    const params = new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri,
        scope: OAUTH_SCOPE,
        state,
        code_challenge: await createCodeChallenge(code_verifier),
        code_challenge_method: 'S256',
    });
    window.location.assign(`${AUTHORIZE_URL}?${params.toString()}`);
};

const takePending = (): TPending | null => {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY); // single use, whatever happens next
    try {
        const pending = raw ? (JSON.parse(raw) as TPending) : null;
        return pending && Date.now() - pending.created_at < PENDING_MAX_AGE_MS ? pending : null;
    } catch {
        return null;
    }
};

export class OAuthError extends Error {}

// What went wrong at /api/oauth/token, with the code and HTTP status so a failed login can be traced.
// Never includes the code, verifier or token.
export const exchangeErrorText = (status: number, data: Record<string, unknown> | null): string => {
    const error = typeof data?.error === 'string' ? data.error : '';
    const description = typeof data?.error_description === 'string' ? data.error_description : '';
    const upstream = typeof data?.upstream_status === 'number' ? `, Deriv HTTP ${data.upstream_status}` : '';
    if (!data) return `The login service did not answer (HTTP ${status}). Please try again later.`;
    if (error === 'oauth_not_configured') return 'The new Deriv login is not configured on the server yet.';
    if (error === 'forbidden_origin') return `The login service refused this page's address (forbidden_origin).`;
    const detail = `${error || 'token_exchange_failed'}, HTTP ${status}${upstream}`;
    return description ? `${description} (${detail})` : `Login failed (${detail}). Please try again.`;
};

// Handles the redirect back from Deriv: verifies state, then exchanges the code server-side.
export const completeOAuthLogin = async (search: string): Promise<TOAuthToken & { return_to: string }> => {
    const params = new URLSearchParams(search);
    const pending = takePending();

    const error = params.get('error');
    if (error) {
        throw new OAuthError(
            error === 'access_denied' ? 'Login was cancelled.' : params.get('error_description') || 'Login failed.'
        );
    }
    const code = params.get('code');
    const state = params.get('state');
    if (!pending || !code || !state || state !== pending.state) {
        throw new OAuthError('This login link is invalid or has expired. Please log in again.');
    }

    let response: Response;
    try {
        response = await fetchWithTimeout(TOKEN_EXCHANGE_PATH, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ code, code_verifier: pending.code_verifier }),
        });
    } catch {
        throw new OAuthError('Could not reach the login service. Check your connection and try again.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || typeof data?.access_token !== 'string')
        throw new OAuthError(exchangeErrorText(response.status, data));
    return { access_token: data.access_token, expires_in: data.expires_in, return_to: pending.return_to };
};
