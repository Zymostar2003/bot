// Vercel Function: POST /api/oauth/token. See server/oauth/exchange-code.ts.
// DERIV_OAUTH_CLIENT_ID and DERIV_OAUTH_REDIRECT_URI are optional overrides in the Vercel project's environment variables.
import { exchangeCode } from '../../server/oauth/exchange-code';

export const POST = (request: Request) =>
    exchangeCode(request, {
        DERIV_OAUTH_CLIENT_ID: process.env.DERIV_OAUTH_CLIENT_ID,
        DERIV_OAUTH_REDIRECT_URI: process.env.DERIV_OAUTH_REDIRECT_URI,
    });
