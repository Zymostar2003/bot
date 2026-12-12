// Helpers for the Copy Trading tab, kept free of MobX and the socket so they can be unit tested.
//
// How Deriv copy trading works (legacy WebSocket API):
// - A trader (leader) turns on `allow_copiers` with `set_settings` (real-money accounts only) and creates an API token
//   with the `read` scope only, which they share with the people who want to copy them.
// - A copier calls `copy_start` with that read-only token, optionally limiting the stakes, trade types and assets
//   copied, and `copy_stop` with the same token to stop.
// - `copytrading_statistics` takes the trader's login ID (e.g. CR1234567), not their token.
// - `copytrading_list` lists the copiers following you and the traders you copy.

export type TCopyTradingStatus = 'logged_out' | 'connecting' | 'unavailable' | 'ready';

// `has_account_connection` is false while the app is on Deriv's public market-data socket, which has no account
// methods at all: then nothing here can work, logged in or not.
export const getCopyTradingStatus = ({
    has_account_connection,
    is_logged_in,
    is_authorizing,
    is_authorized,
}: {
    has_account_connection: boolean;
    is_logged_in: boolean;
    is_authorizing: boolean;
    is_authorized: boolean;
}): TCopyTradingStatus => {
    if (!has_account_connection) return 'unavailable';
    if (!is_logged_in) return 'logged_out';
    if (is_authorized) return 'ready';
    if (is_authorizing) return 'connecting';
    return 'unavailable';
};

// DerivAPIBasic rejects with the whole response ({ error: { code, message } }); plain Errors carry `message`.
export const getApiErrorMessage = (error: unknown, fallback: string): string => {
    const e = error as { error?: { message?: string }; message?: string } | undefined;
    return e?.error?.message || e?.message || fallback;
};

type TToken = { scopes?: string[]; token?: string; display_name?: string };

// A token is safe to share only if `read` is its one and only scope.
export const isReadOnlyToken = (token: TToken): boolean =>
    Array.isArray(token.scopes) && token.scopes.length === 1 && token.scopes[0] === 'read';

export const COPY_TOKEN_NAME = 'CopyTrading';

export const maskToken = (token: string): string =>
    token.length <= 8 ? token : `${token.slice(0, 4)}••••${token.slice(-4)}`;

// Deriv login IDs: a letter prefix (CR, VRTC, MF, ...) followed by digits.
export const isLoginId = (value: string): boolean => /^[A-Z]{2,4}\d{3,}$/.test(value.trim().toUpperCase());

export type TCopyOptions = {
    min_stake: string;
    max_stake: string;
};

export type TCopyStartRequest = {
    copy_start: string;
    min_trade_stake?: number;
    max_trade_stake?: number;
};

const parseStake = (value: string): number | null | undefined => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? n : null;
};

// Validates the copier's inputs and builds the copy_start request, or returns the reason it can't.
export const buildCopyStartRequest = (
    token: string,
    options: TCopyOptions
): { request: TCopyStartRequest } | { error: string } => {
    const trimmed = token.trim();
    if (!trimmed) return { error: "Paste the trader's read-only token first." };
    if (/\s/.test(trimmed)) return { error: 'A token has no spaces in it.' };

    const min = parseStake(options.min_stake);
    const max = parseStake(options.max_stake);
    if (min === null) return { error: 'Minimum stake must be a number above 0.' };
    if (max === null) return { error: 'Maximum stake must be a number above 0.' };
    if (min !== undefined && max !== undefined && min > max) {
        return { error: 'Minimum stake cannot be above the maximum stake.' };
    }

    const request: TCopyStartRequest = { copy_start: trimmed };
    if (min !== undefined) request.min_trade_stake = min;
    if (max !== undefined) request.max_trade_stake = max;
    return { request };
};
