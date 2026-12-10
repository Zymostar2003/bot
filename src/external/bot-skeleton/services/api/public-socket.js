// Connection to Deriv's new public Options WebSocket, made compatible with the legacy v3 API the app was written for.
//
// The new endpoint needs no app_id or authentication and serves market data (active_symbols, ticks, ticks_history,
// trading_times, contracts_for, proposal, time, ping), but renames some fields. This shim rewrites outgoing requests
// and incoming responses so the rest of the app can keep using the legacy field names.
// Docs: https://developers.deriv.com/docs/options/websocket/

export const PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

const MARKET_NAMES = {
    synthetic_index: 'Derived',
    forex: 'Forex',
    indices: 'Stock Indices',
    cryptocurrency: 'Cryptocurrencies',
    commodities: 'Commodities',
};

const SUBMARKET_NAMES = {
    random_index: 'Continuous Indices',
    random_daily: 'Daily Reset Indices',
    crash_index: 'Crash/Boom Indices',
    jump_index: 'Jump Indices',
    range_index: 'Range Break Indices',
    step_index: 'Step Indices',
    forex_basket: 'Forex Basket',
    commodity_basket: 'Commodities Basket',
    americas_OTC: 'American indices',
    asia_oceania_OTC: 'Asian indices',
    europe_OTC: 'European indices',
    major_pairs: 'Major Pairs',
    minor_pairs: 'Minor Pairs',
    non_stable_coin: 'Cryptocurrencies',
    metals: 'Metals',
};

const SUBGROUP_NAMES = {
    synthetics: 'Synthetics',
    baskets: 'Baskets',
    none: 'None',
};

// The new API omits `barrier_category` and gives HIGHER/LOWER their own `higherlower` category; the legacy API (and the
// bot builder's matching in contracts-for.js) put them under `callput` with a non-ATM barrier.
const BARRIER_CATEGORY_BY_CONTRACT_CATEGORY = {
    callput: 'euro_atm',
    callputequal: 'euro_atm',
    higherlower: 'euro_non_atm',
    endsinout: 'euro_non_atm',
    vanilla: 'euro_non_atm',
    staysinout: 'american',
    touchnotouch: 'american',
    highlowticks: 'american',
    runs: 'american',
    multiplier: 'american',
    turbos: 'american',
    digits: 'non_financial',
    asian: 'asian',
    reset: 'reset',
    lookback: 'lookback',
    accumulator: 'accumulator',
};

const toLegacyContract = contract => {
    const legacy = { ...contract };
    legacy.barrier_category =
        contract.barrier_category ?? BARRIER_CATEGORY_BY_CONTRACT_CATEGORY[contract.contract_category];
    if (contract.contract_category === 'higherlower') legacy.contract_category = 'callput';
    return legacy;
};

const toTitle = id =>
    String(id ?? '')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());

// Fields the new API rejects ("field is not allowed") on requests the app still sends.
const UNSUPPORTED_CONTRACTS_FOR_FIELDS = ['currency', 'landing_company', 'landing_company_short', 'product_type'];

const renameSymbol = params => {
    if (params && 'symbol' in params && !('underlying_symbol' in params)) {
        params.underlying_symbol = params.symbol;
        delete params.symbol;
    }
};

export const toNewRequest = request => {
    if ('proposal' in request) renameSymbol(request);
    if (request.buy && request.parameters) renameSymbol(request.parameters);
    if ('contracts_for' in request) UNSUPPORTED_CONTRACTS_FOR_FIELDS.forEach(field => delete request[field]);
    return request;
};

const toLegacySymbol = (item, index) => ({
    ...item,
    symbol: item.symbol ?? item.underlying_symbol,
    display_name: item.display_name ?? item.underlying_symbol_name,
    pip: item.pip ?? item.pip_size,
    market_display_name: item.market_display_name ?? MARKET_NAMES[item.market] ?? toTitle(item.market),
    submarket_display_name: item.submarket_display_name ?? SUBMARKET_NAMES[item.submarket] ?? toTitle(item.submarket),
    subgroup_display_name: item.subgroup_display_name ?? SUBGROUP_NAMES[item.subgroup] ?? toTitle(item.subgroup),
    display_order: item.display_order ?? index + 1,
});

export const toLegacyResponse = response => {
    if (Array.isArray(response.active_symbols)) {
        response.active_symbols = response.active_symbols.map(toLegacySymbol);
    }
    if (Array.isArray(response.contracts_for?.available)) {
        response.contracts_for.available = response.contracts_for.available.map(toLegacyContract);
    }
    if (response.trading_times?.markets) {
        response.trading_times.markets.forEach(market =>
            market.submarkets?.forEach(submarket =>
                submarket.symbols?.forEach(item => {
                    item.symbol = item.symbol ?? item.underlying_symbol;
                    // SmartCharts maps over `events`, which the new API omits when a symbol has none.
                    item.events = item.events ?? [];
                })
            )
        );
    }
    if (response.proposal && !response.error) {
        const { proposal } = response;
        proposal.display_value = proposal.display_value ?? String(proposal.ask_price);
        if (proposal.contract_details?.barrier !== undefined && proposal.barrier === undefined) {
            proposal.barrier = proposal.contract_details.barrier;
        }
    }
    return response;
};

// Returns a real WebSocket whose send()/onmessage translate between the legacy and new formats.
export const createPublicSocket = (url = PUBLIC_WS_URL) => {
    const socket = new WebSocket(url);

    const rawSend = socket.send.bind(socket);
    socket.send = data => {
        try {
            return rawSend(JSON.stringify(toNewRequest(JSON.parse(data))));
        } catch {
            return rawSend(data);
        }
    };

    // DerivAPIBasic reads responses through `connection.onmessage`.
    let handler = null;
    Object.defineProperty(socket, 'onmessage', {
        configurable: true,
        get: () => handler,
        set: fn => {
            handler = fn;
        },
    });
    socket.addEventListener('message', event => {
        if (!handler) return;
        let data = event.data;
        try {
            data = JSON.stringify(toLegacyResponse(JSON.parse(event.data)));
        } catch {
            // Not JSON: pass through untouched.
        }
        handler.call(socket, new MessageEvent('message', { data }));
    });

    return socket;
};
