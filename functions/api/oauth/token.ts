// Cloudflare Pages Function: POST /api/oauth/token. See server/oauth/exchange-code.ts.
// DERIV_OAUTH_CLIENT_ID and DERIV_OAUTH_REDIRECT_URI are optional overrides in the Pages project's environment variables.
import { exchangeCode, TOAuthServerEnv } from '../../../server/oauth/exchange-code';

export const onRequestPost = ({ request, env }: { request: Request; env: TOAuthServerEnv }) =>
    exchangeCode(request, env);
