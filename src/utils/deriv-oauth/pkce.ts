// PKCE helpers (RFC 7636) using the browser's Web Crypto API.

const base64Url = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');

export const randomString = (byte_length = 32) => base64Url(crypto.getRandomValues(new Uint8Array(byte_length)));

// 32 random bytes -> 43-char verifier, within RFC 7636's 43-128 range.
export const createCodeVerifier = () => randomString(32);

export const createCodeChallenge = async (verifier: string) =>
    base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
