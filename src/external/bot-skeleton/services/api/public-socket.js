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

// The options API sends amounts and spots as strings ("0.58"); the legacy API (and the bot, its totals and the
// blocks users do arithmetic with, e.g. martingale stakes) expect numbers, or "0" + "0.58" gives "00.58".
const NUMERIC_FIELDS = [
    'amount',
    'ask_price',
    'balance',
    'balance_after',
    'bid_price',
    'buy_price',
    'current_spot',
    'entry_spot',
    'entry_tick',
    'exit_spot',
    'exit_tick',
    'payout',
    'profit',
    'profit_percentage',
    'sell_price',
    'sold_for',
];

const TIME_FIELDS = [
    'date_expiry',
    'date_settlement',
    'date_start',
    'entry_spot_time',
    'entry_tick_time',
    'exit_spot_time',
    'exit_tick_time',
    'purchase_time',
    'sell_spot_time',
    'sell_time',
];

const toNumbers = (item, fields = NUMERIC_FIELDS) => {
    if (!item || typeof item !== 'object') return;
    fields.forEach(field => {
        const value = item[field];
        if (typeof value === 'string' && value.trim() !== '') {
            const number = Number(value.replace(/,/g, ''));
            if (Number.isFinite(number)) item[field] = number;
        }
    });
};

const isSet = value => value !== undefined && value !== null && value !== '';
const firstSet = (...values) => values.find(isSet);

// Fills the legacy names the bot's transactions and journal read (entry/exit tick, their time and display text),
// whichever of the old (entry_tick) or new (entry_spot) names the contract arrives with.
const toLegacyOpenContract = contract => {
    // Kept as sent, before conversion, so the display keeps the trailing zeros ("1234.50").
    const entry_text = firstSet(
        contract.entry_tick_display_value,
        contract.entry_spot_display_value,
        contract.entry_tick,
        contract.entry_spot
    );
    const exit_text = firstSet(
        contract.exit_tick_display_value,
        contract.exit_spot_display_value,
        contract.exit_tick,
        contract.exit_spot,
        contract.sell_spot_display_value,
        contract.sell_spot
    );
    toNumbers(contract);
    toNumbers(contract, ['sell_spot']);
    toNumbers(contract, TIME_FIELDS);
    contract.underlying = contract.underlying ?? contract.underlying_symbol;
    contract.entry_tick = firstSet(contract.entry_tick, contract.entry_spot);
    contract.entry_tick_time = firstSet(contract.entry_tick_time, contract.entry_spot_time);
    contract.exit_tick = firstSet(contract.exit_tick, contract.exit_spot, contract.sell_spot);
    contract.exit_tick_time = firstSet(contract.exit_tick_time, contract.exit_spot_time, contract.sell_spot_time);
    if (!isSet(contract.entry_tick_display_value) && isSet(entry_text))
        contract.entry_tick_display_value = String(entry_text);
    if (!isSet(contract.exit_tick_display_value) && isSet(exit_text))
        contract.exit_tick_display_value = String(exit_text);
    Object.keys(contract).forEach(key => contract[key] === undefined && delete contract[key]);
};

export const toLegacyResponse = response => {
    if (response.proposal_open_contract && typeof response.proposal_open_contract === 'object') {
        toLegacyOpenContract(response.proposal_open_contract);
    }
    ['buy', 'sell', 'transaction', 'balance'].forEach(key => toNumbers(response[key]));
    if (response.proposal && typeof response.proposal === 'object') toNumbers(response.proposal);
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
