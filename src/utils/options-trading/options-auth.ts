import { getAppId } from '@/components/shared';
import { fetchWithTimeout } from '@/utils/fetch-with-timeout';

// Authenticated trading on Deriv's options API (https://developers.deriv.com/docs/options/websocket/):
// GET  /trading/v1/options/accounts              -> { data: [{ account_id, currency, account_type, status, ... }] }
// POST /trading/v1/options/accounts/{id}/otp      -> { data: { url: 'wss://.../options/ws/{demo|real}?otp=...' } }
// Both take `Authorization: Bearer <OAuth2 access token or PAT>`. The OTP is single use and valid for 120 s.
//
// The token comes from the new OAuth login (src/utils/deriv-oauth). It is never logged or put in a URL.
// So the user stays logged in after closing the tab or the browser, it is kept in this site's localStorage with
// its expiry, shared by every tab of the site (logging out in one tab logs out the others). Deriv issues no
// refresh tokens, so on expiry, a 401 or Log out the token is dropped (and removed from storage) and the user
// logs in again.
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

const SESSION_KEY = 'deriv_options_session';

let access_token: string | null = null;
let access_expires_at: number | null = null;
let expiry_timer: ReturnType<typeof setTimeout> | null = null;
let signed_out_reason = '';
const listeners = new Set<() => void>();

// Refuse to use a token in its last minute rather than fail mid-trade.
const EXPIRY_MARGIN_MS = 60 * 1000;
// setTimeout overflows above ~24.8 days; Deriv tokens can last 30.
const MAX_TIMER_MS = 2 ** 31 - 1;

type TSaved = { token: string; expires_at: number | null };

const saveSession = (saved: TSaved | null) => {
    try {
        if (saved) localStorage.setItem(SESSION_KEY, JSON.stringify(saved));
        else localStorage.removeItem(SESSION_KEY);
        // Earlier versions kept it per tab; don't leave a copy behind.
        sessionStorage.removeItem(SESSION_KEY);
    } catch {
        // Storage unavailable (private mode, quota): the login still works until reload.
    }
};

const parseSaved = (raw: string | null): TSaved | null => {
    try {
        const saved = JSON.parse(raw || 'null') as TSaved | null;
        if (!saved || typeof saved.token !== 'string' || !saved.token) return null;
        if (saved.expires_at !== null && !(saved.expires_at > Date.now())) return null;
        return saved;
    } catch {
        return null;
    }
};

const readSession = (): TSaved | null => {
    try {
        // A login saved per tab by an earlier version is picked up once, then moved.
        return parseSaved(localStorage.getItem(SESSION_KEY)) ?? parseSaved(sessionStorage.getItem(SESSION_KEY));
    } catch {
        return null;
    }
};

const applyToken = (token: string | null, expires_at: number | null, reason: string) => {
    if (expiry_timer) clearTimeout(expiry_timer);
    expiry_timer = null;
    access_token = token || null;
    access_expires_at = access_token ? expires_at : null;
    signed_out_reason = access_token ? '' : reason;
    saveSession(access_token ? { token: access_token, expires_at } : null);
    if (access_token && expires_at !== null) {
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
};

export const setOptionsAccessToken = (token: string | null, expires_in_seconds?: number, reason = '') => {
    const expires_at =
        token && expires_in_seconds && expires_in_seconds > 0
            ? Date.now() + expires_in_seconds * 1000 - EXPIRY_MARGIN_MS
            : null;
    applyToken(token, expires_at, reason);
    listeners.forEach(listener => listener());
};

// Picks up the saved login on load (before any store reads hasOptionsAccessToken).
const restored = readSession();
if (restored) applyToken(restored.token, restored.expires_at, '');
else saveSession(null);

// Another tab of the site logged in or out.
if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
        if (event.key !== SESSION_KEY && event.key !== null) return;
        const saved = parseSaved(event.key === null ? null : event.newValue);
        if ((saved?.token ?? null) === access_token) return;
        applyToken(saved?.token ?? null, saved?.expires_at ?? null, saved ? '' : 'You logged out in another tab.');
        listeners.forEach(listener => listener());
    });
}

export const hasOptionsAccessToken = () => !!access_token;

// Why the user was signed out (expiry, rejected token), for the UI. Empty if they never logged in.
export const getSignedOutReason = () => signed_out_reason;

export const onOptionsAuthChange = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

// Hands this login (or its absence) to the site's own DTrader app in the DTrader tab (pages/dtrader), so it opens
// signed in. A message to that frame's exact origin only; never a URL, never logged.
export const shareSessionWith = (
    target: Window,
    origin: string,
    account_id?: string,
    extra: Record<string, string | number | boolean | null> = {}
) => {
    target.postMessage(
        {
            ...extra,
            type: 'dtrader:session',
            token: access_token,
            expires_at: access_token ? access_expires_at : null,
            account_id: access_token ? (account_id ?? null) : null,
        },
        origin
    );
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
    const response = await fetchWithTimeout(`${OPTIONS_API_BASE}${path}`, { method, headers: buildHeaders() });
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
