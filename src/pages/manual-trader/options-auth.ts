import { getAppId } from '@/components/shared';

// Authenticated trading on Deriv's options API (https://developers.deriv.com/docs/options/websocket/):
// GET  /trading/v1/options/accounts              -> { data: [{ account_id, currency, account_type, status, ... }] }
// POST /trading/v1/options/accounts/{id}/otp      -> { data: { url: 'wss://.../options/ws/{demo|real}?otp=...' } }
// Both take `Authorization: Bearer <OAuth2 access token or PAT>`. The OTP is single use and valid for 120 s.
//
// The token comes from the new OAuth login (src/utils/deriv-oauth). It is held in memory only: never
// persisted, logged or put in a URL, so a page reload means logging in again. Deriv issues no refresh
// tokens, so on expiry or a 401 the token is dropped and the user logs in again.
const OPTIONS_API_BASE = 'https://api.derivws.com/trading/v1/options';
const TRADING_WS_HOST = 'api.derivws.com';
const GENERIC_APP_ID = '1089';

export type TAccountType = 'demo' | 'real';

export type TOptionsAccount = {
    account_id: string;
    currency: string;
    account_type: TAccountType;
    status: 'active' | 'inactive';
    balance: number;
};

let access_token: string | null = null;
let expiry_timer: ReturnType<typeof setTimeout> | null = null;
let signed_out_reason = '';
const listeners = new Set<() => void>();

// Refuse to use a token in its last minute rather than fail mid-trade.
const EXPIRY_MARGIN_MS = 60 * 1000;
// setTimeout overflows above ~24.8 days; Deriv tokens can last 30.
const MAX_TIMER_MS = 2 ** 31 - 1;

export const setOptionsAccessToken = (token: string | null, expires_in_seconds?: number, reason = '') => {
    if (expiry_timer) clearTimeout(expiry_timer);
    expiry_timer = null;
    access_token = token || null;
    signed_out_reason = access_token ? '' : reason;
    if (access_token && expires_in_seconds && expires_in_seconds > 0) {
        const expires_at = Date.now() + expires_in_seconds * 1000 - EXPIRY_MARGIN_MS;
        const schedule = () => {
            const remaining = expires_at - Date.now();
            if (remaining <= 0) {
                setOptionsAccessToken(null, undefined, 'Your Deriv session expired. Log in again to trade.');
                return;
            }
            expiry_timer = setTimeout(schedule, Math.min(remaining, MAX_TIMER_MS));
        };
        schedule();
    }
    listeners.forEach(listener => listener());
};

export const hasOptionsAccessToken = () => !!access_token;

// Why the user was signed out (expiry, rejected token), for the UI. Empty if they never logged in.
export const getSignedOutReason = () => signed_out_reason;

export const onOptionsAuthChange = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

const buildHeaders = () => {
    if (!access_token) throw new Error('Not signed in for options trading.');
    const headers: Record<string, string> = { Authorization: `Bearer ${access_token}` };
    // Required for personal access tokens. Never send the generic fallback app id.
    const app_id = String(getAppId() ?? '');
    if (app_id && app_id !== GENERIC_APP_ID) headers['Deriv-App-ID'] = app_id;
    return headers;
};

const request = async <T>(path: string, method: 'GET' | 'POST'): Promise<T> => {
    const response = await fetch(`${OPTIONS_API_BASE}${path}`, { method, headers: buildHeaders() });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = body?.errors?.[0]?.message ?? `Request failed (${response.status}).`;
        // No refresh tokens: drop the rejected token; the user logs in again (never automatically).
        if (response.status === 401)
            setOptionsAccessToken(null, undefined, 'Deriv rejected your session. Log in again.');
        throw new Error(message);
    }
    return body.data as T;
};

export const getOptionsAccounts = () => request<TOptionsAccount[]>('/accounts', 'GET');

// Returns the one-time WebSocket URL, after checking it points at the expected Deriv socket for the account type.
export const getTradingSocketUrl = async (account: TOptionsAccount) => {
    const { url } = await request<{ url: string }>(`/accounts/${encodeURIComponent(account.account_id)}/otp`, 'POST');
    const parsed = new URL(url);
    if (
        parsed.protocol !== 'wss:' ||
        parsed.hostname !== TRADING_WS_HOST ||
        !parsed.pathname.endsWith(`/options/ws/${account.account_type}`)
    ) {
        throw new Error('Unexpected trading socket address.');
    }
    return url;
};
