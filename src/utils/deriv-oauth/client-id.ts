// Public OAuth client settings for the new Deriv login, shared by the browser and the token-exchange function.
// The client_id is not a secret (PKCE public client). It can be overridden with DERIV_OAUTH_CLIENT_ID.
// Every site address that uses the login must list `<origin>/oauth/callback` as a Redirect URL in the
// Deriv dashboard (developers.deriv.com), or Deriv refuses the login.
export const DEFAULT_OAUTH_CLIENT_ID = '33ZkuVv54FLEmaUKYCKKm';
export const OAUTH_CALLBACK_PATH = '/oauth/callback';
