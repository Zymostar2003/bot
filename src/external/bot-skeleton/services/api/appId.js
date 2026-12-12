import { getAppId, getSocketURL } from '@/components/shared';
import { website_name } from '@/utils/site-config';
import DerivAPIBasic from '@deriv/deriv-api/dist/DerivAPIBasic';
import { getInitialLanguage } from '@deriv-com/translations';
import APIMiddleware from './api-middleware';
import { createPublicSocket } from './public-socket';

// The legacy v3 endpoint (ws.derivws.com/websockets/v3) refuses connections, so by default the app uses Deriv's new
// public endpoint. A server set on the /endpoint page (QA/testing) still goes to the legacy v3 URL.
export const isLegacyServerConfigured = () => !!localStorage.getItem('config.server_url');

const createLegacySocket = () => {
    const cleanedServer = getSocketURL().replace(/[^a-zA-Z0-9.]/g, '');
    const cleanedAppId = getAppId()?.replace?.(/[^a-zA-Z0-9]/g, '') ?? getAppId();
    const socket_url = `wss://${cleanedServer}/websockets/v3?app_id=${cleanedAppId}&l=${getInitialLanguage()}&brand=${website_name.toLowerCase()}`;
    return new WebSocket(socket_url);
};

// `socket_url`: an account's authenticated options socket (one-time OTP address) instead of the public one. It
// speaks the same new API as the public endpoint, so it goes through the same translation shim.
export const generateDerivApiInstance = socket_url => {
    let deriv_socket;
    if (socket_url) deriv_socket = createPublicSocket(socket_url);
    else deriv_socket = isLegacyServerConfigured() ? createLegacySocket() : createPublicSocket();
    const deriv_api = new DerivAPIBasic({
        connection: deriv_socket,
        middleware: new APIMiddleware({}),
    });
    return deriv_api;
};

export const getLoginId = () => {
    const login_id = localStorage.getItem('active_loginid');
    if (login_id && login_id !== 'null') return login_id;
    return null;
};

export const V2GetActiveToken = () => {
    const token = localStorage.getItem('authToken');
    if (token && token !== 'null') return token;
    return null;
};

export const V2GetActiveClientId = () => {
    const token = V2GetActiveToken();

    if (!token) return null;
    const account_list = JSON.parse(localStorage.getItem('accountsList'));
    if (account_list && account_list !== 'null') {
        const active_clientId = Object.keys(account_list).find(key => account_list[key] === token);
        return active_clientId;
    }
    return null;
};

export const getToken = () => {
    const active_loginid = getLoginId();
    const client_accounts = JSON.parse(localStorage.getItem('accountsList')) ?? undefined;
    const active_account = (client_accounts && client_accounts[active_loginid]) || {};
    return {
        token: active_account ?? undefined,
        account_id: active_loginid ?? undefined,
    };
};
