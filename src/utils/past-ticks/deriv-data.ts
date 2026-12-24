import { priceKey, TPrice, TPriceRequest } from './replay';

/** Sends one request over the app's Deriv connection (api_base.api.send) and gives Deriv's answer. */
export type TSend = (request: Record<string, unknown>) => Promise<unknown>;

type TResponse = {
    error?: { message?: string; code?: string };
    history?: { times?: unknown[]; prices?: unknown[] };
    pip_size?: unknown;
    proposal?: { payout?: unknown; ask_price?: unknown };
};

/** Deriv's error message, whether the connection rejects with it or answers with it. */
const errorOf = (e: unknown): string => {
    const value = e as { error?: { message?: string }; message?: string } | undefined;
    return value?.error?.message || value?.message || String(e);
};

const ask = async (send: TSend, request: Record<string, unknown>): Promise<TResponse> => {
    let response: TResponse;
    try {
        response = ((await send(request)) ?? {}) as TResponse;
    } catch (e) {
        throw new Error(errorOf(e));
    }
    if (response.error) throw new Error(errorOf(response));
    return response;
};

export type TPastTicks = {
    symbol: string;
    /** Decimal places of the market's prices, as Deriv gives them (pip_size). */
    pip: number;
    epochs: Float64Array;
    quotes: Float64Array;
};

/** Deriv gives at most this many ticks per request (the trade engine's ticks service asks for the same). */
const PAGE_SIZE = 5000;

/**
 * The market's ticks over the last `hours` hours, oldest first, read back page by page from the latest tick. Deriv
 * keeps about a day of ticks: past its oldest tick it answers with the newest ones again, and reading stops there.
 */
export const fetchPastTicks = async (
    send: TSend,
    symbol: string,
    {
        hours = 24,
        max_pages = 100,
        onProgress,
    }: { hours?: number; max_pages?: number; onProgress?: (progress: { ticks: number; hours: number }) => void } = {}
): Promise<TPastTicks> => {
    const pages: { times: number[]; prices: number[] }[] = [];
    let oldest = Infinity;
    let newest = -Infinity;
    let pip: number | undefined;
    let count = 0;
    let end = 'latest';
    for (let page = 0; page < max_pages; page++) {
        const response = await ask(send, { ticks_history: symbol, end, count: PAGE_SIZE, style: 'ticks' });
        const times = (response.history?.times ?? []).map(Number);
        const prices = (response.history?.prices ?? []).map(Number);
        if (pip === undefined && response.pip_size !== undefined && Number.isInteger(Number(response.pip_size)))
            pip = Number(response.pip_size);
        const page_times: number[] = [];
        const page_prices: number[] = [];
        times.forEach((time, k) => {
            if (time < oldest && Number.isFinite(time) && Number.isFinite(prices[k])) {
                page_times.push(time);
                page_prices.push(prices[k]);
            }
        });
        if (!page_times.length) break;
        pages.unshift({ times: page_times, prices: page_prices });
        oldest = page_times[0];
        newest = Math.max(newest, page_times[page_times.length - 1]);
        count += page_times.length;
        onProgress?.({ ticks: count, hours: (newest - oldest) / 3600 });
        if (newest - oldest >= hours * 3600) break;
        end = String(oldest - 1);
    }
    if (pip === undefined) throw new Error(`Deriv did not say how many decimals ${symbol} has.`);
    const from = newest - hours * 3600;
    const epochs: number[] = [];
    const quotes: number[] = [];
    pages.forEach(({ times, prices }) =>
        times.forEach((time, k) => {
            if (time < from) return;
            // Ticks from one page to the next follow each other; anything else is left out rather than reordered.
            if (epochs.length && time <= epochs[epochs.length - 1]) return;
            epochs.push(time);
            quotes.push(prices[k]);
        })
    );
    return { symbol, pip, epochs: Float64Array.from(epochs), quotes: Float64Array.from(quotes) };
};

/**
 * The proposal for a contract the bot buys: the same contract the trade engine prices and buys
 * (tradeOptionToProposal and tradeOptionToBuy in tradeEngine/utils/helpers.js).
 */
export const proposalRequest = ({ contract_type, trade_options: options }: TPriceRequest) => {
    const request: Record<string, unknown> = {
        proposal: 1,
        amount: options.amount,
        basis: options.basis,
        contract_type,
        currency: options.currency,
        duration: options.duration,
        duration_unit: options.duration_unit,
        symbol: options.symbol,
    };
    if (options.prediction !== undefined) request.selected_tick = options.prediction;
    if (!['TICKLOW', 'TICKHIGH'].includes(contract_type) && options.prediction !== undefined) {
        request.barrier = options.prediction;
    } else if (options.barrierOffset !== undefined) {
        request.barrier = options.barrierOffset;
    }
    if (options.secondBarrierOffset !== undefined) request.barrier2 = options.secondBarrierOffset;
    return request;
};

/** Errors the trade engine waits out and retries instead of stopping the bot (shouldThrowError in its helpers). */
const TEMPORARY_ERRORS = [
    'CallError',
    'WrongResponse',
    'GetProposalFailure',
    'RateLimit',
    'DisconnectError',
    'ConnectionLost',
    'MarketIsClosed',
    'OpenPositionLimitExceeded',
];

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Deriv's price for each contract, a few at a time, added to `prices` by priceKey. A contract Deriv refuses keeps
 * Deriv's reason, so the replay stops there as the bot would. A connection problem is retried; if it lasts, this
 * throws, and the test shows it instead of a result.
 */
export const fetchPrices = async (
    send: TSend,
    requests: TPriceRequest[],
    prices: Record<string, TPrice>,
    { at_once = 4, retry_ms = [1000, 2000, 4000] }: { at_once?: number; retry_ms?: number[] } = {}
) => {
    const queue = [...requests];
    const priceOf = async (request: TPriceRequest): Promise<TPrice> => {
        let last = '';
        for (let attempt = 0; attempt <= retry_ms.length; attempt++) {
            if (attempt) await wait(retry_ms[attempt - 1]);
            let response: TResponse | undefined;
            try {
                response = ((await send(proposalRequest(request))) ?? {}) as TResponse;
            } catch (e) {
                response = (e ?? {}) as TResponse;
            }
            const payout = Number(response?.proposal?.payout);
            const ask_price = Number(response?.proposal?.ask_price);
            if (response?.proposal && !response.error && Number.isFinite(payout) && Number.isFinite(ask_price)) {
                return { payout, ask_price };
            }
            const code = response?.error?.code;
            const message = response?.error?.message;
            if (code && message && !TEMPORARY_ERRORS.includes(code)) return { error: message };
            last = message || errorOf(response);
        }
        throw new Error(`Could not get Deriv's price for ${request.contract_type}: ${last}`);
    };
    const next = async (): Promise<void> => {
        const request = queue.shift();
        if (!request) return;
        prices[priceKey(request.contract_type, request.trade_options)] = await priceOf(request);
        return next();
    };
    await Promise.all(new Array(Math.min(at_once, queue.length)).fill(0).map(() => next()));
};
