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

// Requests whose effect on the account can't be known once the connection drops after they were sent: retrying
// one could buy (or sell) twice, so they fail with a code the bot's retry loop does not swallow.
const OUTCOME_UNKNOWN_REQUESTS = ['buy', 'sell', 'sell_expired', 'cancel', 'contract_update'];
export const DISCONNECT_ERROR = 'DisconnectError';
export const CONNECTION_LOST_ERROR = 'ConnectionLost';

const requestName = request =>
    Object.keys(request ?? {}).find(key => !['req_id', 'passthrough', 'subscribe'].includes(key)) ?? 'unknown';

// DerivAPIBasic never settles a request whose connection closes: it only sends once connected and only if not
// closed, and its close handler leaves `pendingRequests` alone. Every `await api.send(...)` (authorize,
// ticks_history, active_symbols, the chart's subscriptions, the bot's buy) made just before or during a Wi-Fi drop
// therefore waited forever, so whatever awaited it (the account sign-in, the chart, the bot) stayed frozen even
// after the network and the socket came back. Here every pending request fails as soon as its socket closes, and a
// request made on an already closed socket fails at once, with DisconnectError, the code the app's retry helpers
// (doUntilDone) already retry on the replacement connection.
const failRequestsOnClose = (deriv_api, socket) => {
    const sent = new Map(); // req_id -> request name, for requests that reached the socket
    const raw_send = socket.send;
    socket.send = data => {
        try {
            const request = JSON.parse(data);
            if (request?.req_id) sent.set(Number(request.req_id), requestName(request));
        } catch {
            /* not JSON */
        }
        return raw_send.call(socket, data);
    };

    const failPending = () => {
        const pending = deriv_api.pendingRequests ?? {};
        Object.keys(pending).forEach(req_id => {
            const source = pending[req_id];
            delete pending[req_id];
            const name = sent.get(Number(req_id));
            const outcome_unknown = !!name && OUTCOME_UNKNOWN_REQUESTS.includes(name);
            const code = outcome_unknown ? CONNECTION_LOST_ERROR : DISCONNECT_ERROR;
            const message = outcome_unknown
                ? `The connection dropped after "${name}" was sent: check your statement for its result.`
                : 'The connection to the server was lost.';
            try {
                source?.error?.({ error: { code, message }, msg_type: name, echo_req: { req_id: Number(req_id) } });
            } catch {
                /* already finished */
            }
        });
        sent.clear();
    };

    socket.addEventListener('close', failPending);

    const send_and_get_source = deriv_api.sendAndGetSource.bind(deriv_api);
    deriv_api.sendAndGetSource = request => {
        const source = send_and_get_source(request);
        // CLOSING or CLOSED: it will never be sent. Failed on the next turn, once the caller is listening.
        if (socket.readyState > 1) setTimeout(failPending, 0);
        return source;
    };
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
    failRequestsOnClose(deriv_api, deriv_socket);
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
