/* eslint-disable no-confusing-arrow */
import { Map } from 'immutable';
import { clearAuthData } from '@/utils/auth-utils';
import { connectionLog } from '@/utils/connection-log';
import { getLast, historyToTicks } from '../../utils/binary-utils';
import { observer as globalObserver } from '../../utils/observer';
import { doUntilDone, getUUID } from '../tradeEngine/utils/helpers';
import { CONNECTION_STATUS, connectionStatus$ } from './observables/connection-status-stream';
import { api_base } from './api-base';

/** Waits before trying again when re-subscribing after a reconnect fails. */
const RESUBSCRIBE_RETRY_MS = [2000, 5000, 10000];

const parseTick = tick => ({
    epoch: +tick.epoch,
    quote: +tick.quote,
});

const parseOhlc = ohlc => ({
    open: +ohlc.open,
    high: +ohlc.high,
    low: +ohlc.low,
    close: +ohlc.close,
    epoch: +(ohlc.open_time || ohlc.epoch),
});

const parseCandles = candles => candles.map(t => parseOhlc(t));

const updateTicks = (ticks, newTick) => (getLast(ticks).epoch >= newTick.epoch ? ticks : [...ticks.slice(1), newTick]);

const updateCandles = (candles, ohlc) => {
    const lastCandle = getLast(candles);
    if (
        (lastCandle.open === ohlc.open &&
            lastCandle.high === ohlc.high &&
            lastCandle.low === ohlc.low &&
            lastCandle.close === ohlc.close &&
            lastCandle.epoch === ohlc.epoch) ||
        lastCandle.epoch > ohlc.epoch
    ) {
        return candles;
    }
    const prevCandles = lastCandle.epoch === ohlc.epoch ? candles.slice(0, -1) : candles.slice(1);
    return [...prevCandles, ohlc];
};

const getType = isCandle => (isCandle ? 'candles' : 'ticks');

export default class TicksService {
    constructor() {
        this.ticks = new Map();
        this.candles = new Map();
        this.tickListeners = new Map();
        this.ohlcListeners = new Map();
        this.subscriptions = new Map();
        this.ticks_history_promise = null;
        this.active_symbols_promise = null;
        this.candles_promise = null;

        this.observe();
    }

    requestPipSizes() {
        if (this.pipSizes) {
            return Promise.resolve(this.pipSizes);
        }

        if (!this.active_symbols_promise) {
            this.active_symbols_promise = new Promise(resolve => {
                this.pipSizes = api_base.pip_sizes;
                resolve(this.pipSizes);
            });
        }
        return this.active_symbols_promise;
    }

    async request(options) {
        return new Promise((resolve, reject) => {
            const { symbol, granularity } = options;

            const style = getType(granularity);

            if (style === 'ticks' && this.ticks.has(symbol)) {
                resolve(this.ticks.get(symbol));
            }

            if (style === 'candles' && this.candles.hasIn([symbol, Number(granularity)])) {
                resolve(this.candles.getIn([symbol, Number(granularity)]));
            }
            this.requestStream({ ...options, style })
                .then(res => {
                    resolve(res);
                })
                .catch(e => {
                    reject(e);
                });
        });
    }

    monitor(options) {
        return new Promise((resolve, reject) => {
            // `quiet`: for UI listeners (e.g. the Analysis Tool) that must not emit bot lifecycle events, since
            // 'bot.bot_ready' resets the run panel's running state.
            const { symbol, granularity, callback, quiet } = options;

            const type = getType(granularity);

            const key = getUUID();
            this.request(options)
                .then(res => {
                    if (type === 'ticks') {
                        this.tickListeners = this.tickListeners.setIn([symbol, key], callback);
                        if (!quiet) {
                            globalObserver.emit('bot.bot_ready');
                            api_base.toggleRunButton(false);
                        }
                    } else {
                        this.ohlcListeners = this.ohlcListeners.setIn([symbol, Number(granularity), key], callback);
                    }
                    // request() already fetched (and internally broadcast) this data before
                    // the listener above was registered, so without this the caller's
                    // callback would only fire on the *next* live tick/candle — unnoticeable
                    // for fast-ticking symbols, but a real hang for slow ones (e.g. Jump
                    // Indices can go a minute+ between ticks) since callers render "waiting
                    // for data" until their first callback call.
                    callback(res);
                    resolve(key);
                })
                .catch(e => {
                    if (!quiet) {
                        globalObserver.emit('Error', e);
                        api_base.toggleRunButton(false);
                    }
                    this.ticks_history_promise = null;
                    reject(e);
                });
        });
    }

    async stopMonitor(options) {
        const { symbol, granularity, key } = options;
        const type = getType(granularity);

        if (type === 'ticks' && this.tickListeners.hasIn([symbol, key])) {
            this.tickListeners = this.tickListeners.deleteIn([symbol, key]);
        }

        if (type === 'candles' && this.ohlcListeners.hasIn([symbol, Number(granularity), key])) {
            this.ohlcListeners = this.ohlcListeners.deleteIn([symbol, Number(granularity), key]);
        }

        await this.unsubscribeIfEmptyListeners(options);
    }

    async unsubscribeIfEmptyListeners(options) {
        const { symbol, granularity } = options;

        let needToUnsubscribe = false;

        const tickListener = this.tickListeners.get(symbol);

        if (tickListener && !tickListener.size) {
            this.tickListeners = this.tickListeners.delete(symbol);
            this.ticks = this.ticks.delete(symbol);
            needToUnsubscribe = true;
        }

        const ohlcListener = this.ohlcListeners.getIn([symbol, Number(granularity)]);

        if (ohlcListener && !ohlcListener.size) {
            this.ohlcListeners = this.ohlcListeners.deleteIn([symbol, Number(granularity)]);
            this.candles = this.candles.deleteIn([symbol, Number(granularity)]);
            needToUnsubscribe = true;
        }

        if (needToUnsubscribe) {
            await this.unsubscribeAllAndSubscribeListeners(symbol);
        }
    }

    unsubscribeAllAndSubscribeListeners(symbol) {
        const ohlcSubscriptions = this.subscriptions.getIn(['ohlc', symbol]);

        const subscription = [...(ohlcSubscriptions ? Array.from(ohlcSubscriptions.values()) : [])];

        Promise.all(subscription.map(id => doUntilDone(() => api_base.api.forget(id))));
        this.dropLiveStreams(`candles:${symbol}:`);

        this.subscriptions = new Map();
    }

    updateTicksAndCallListeners(symbol, ticks) {
        if (this.ticks.get(symbol) === ticks) {
            return;
        }
        this.ticks = this.ticks.set(symbol, ticks);

        const listeners = this.tickListeners.get(symbol);

        if (listeners) {
            listeners.forEach(callback => callback(this.ticks.get(symbol)));
        }
    }

    updateCandlesAndCallListeners(address, candles) {
        if (this.ticks.getIn(address) === candles) {
            return;
        }
        this.candles = this.candles.setIn(address, candles);

        const listeners = this.ohlcListeners.getIn(address);

        if (listeners) {
            listeners.forEach(callback => callback(this.candles.getIn(address)));
        }
    }

    observe() {
        if (api_base.api) {
            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'tick') {
                    const { tick } = data;
                    const { symbol, id } = tick;
                    if (this.ticks.has(symbol)) {
                        this.subscriptions = this.subscriptions.setIn(['tick', symbol], id);
                        this.updateTicksAndCallListeners(symbol, updateTicks(this.ticks.get(symbol), parseTick(tick)));
                    }
                }

                if (data.msg_type === 'ohlc') {
                    const { ohlc } = data;
                    const { symbol, granularity, id } = ohlc;
                    if (this.candles.hasIn([symbol, Number(granularity)])) {
                        this.subscriptions = this.subscriptions.setIn(['ohlc', symbol, Number(granularity)], id);
                        const address = [symbol, Number(granularity)];
                        this.updateCandlesAndCallListeners(
                            address,
                            updateCandles(this.candles.getIn(address), parseOhlc(ohlc))
                        );
                    }
                }
            });
            api_base.pushSubscription(subscription);
        }
        // The server forgets a socket's subscriptions with the socket. When api_base opens a replacement (after a
        // Wi-Fi drop), ask again for every stream someone is listening to, or a running bot never gets another tick.
        // (Its listener above keeps hearing the new socket: api_base gives every instance the same message stream.)
        const status_subscription = connectionStatus$.subscribe(status => {
            if (status === CONNECTION_STATUS.OPENED) this.resubscribeAfterReconnect();
        });
        api_base.pushSubscription(status_subscription);
    }

    resubscribeAfterReconnect() {
        // Nothing was asked for yet, or it was asked on this very socket.
        if (!this.live_streams_api || this.live_streams_api === api_base.api) return;
        const tick_symbols = [...this.tickListeners.keys()].filter(symbol => this.tickListeners.get(symbol)?.size);
        const candle_streams = [];
        this.ohlcListeners.forEach((by_granularity, symbol) =>
            by_granularity.forEach((listeners, granularity) => {
                if (listeners?.size) candle_streams.push({ symbol, granularity });
            })
        );
        if (!tick_symbols.length && !candle_streams.length) return;
        connectionLog(
            'bot',
            `new connection: subscribing again to ${tick_symbols.concat(candle_streams.map(c => c.symbol))}`
        );
        this.stream_promises = new Map();
        this.subscriptions = new Map();
        const api = api_base.api;
        // The server can refuse the first request on a fresh connection (e.g. InternalServerError): try a few more
        // times, as long as this connection is still the current one and something still listens to the stream.
        const resubscribe = (symbol, options, is_listened, attempt = 0) =>
            this.requestTicks(options).catch(e => {
                const reason = e?.error?.message ?? e?.message ?? e;
                if (attempt >= RESUBSCRIBE_RETRY_MS.length) {
                    connectionLog('bot', `could not subscribe again to ${symbol}: ${reason}`);
                    return;
                }
                connectionLog('bot', `could not subscribe again to ${symbol} (${reason}): trying again`);
                setTimeout(() => {
                    if (api_base.api === api && is_listened()) resubscribe(symbol, options, is_listened, attempt + 1);
                }, RESUBSCRIBE_RETRY_MS[attempt]);
            });
        tick_symbols.forEach(symbol =>
            resubscribe(symbol, { symbol, style: 'ticks' }, () => !!this.tickListeners.get(symbol)?.size)
        );
        candle_streams.forEach(({ symbol, granularity }) =>
            resubscribe(
                symbol,
                { symbol, granularity, style: 'candles' },
                () => !!this.ohlcListeners.get(symbol)?.get(granularity)?.size
            )
        );
    }

    requestStream(options) {
        const stringified_options = JSON.stringify(options);

        if (!this.stream_promises) {
            this.stream_promises = new Map();
        }

        if (this.stream_promises.has(stringified_options)) {
            return this.stream_promises.get(stringified_options);
        }

        const promise = this.requestPipSizes().then(() => this.requestTicks(options));
        this.stream_promises.set(stringified_options, promise);
        promise.catch(() => {
            this.stream_promises?.delete(stringified_options);
        });

        return promise;
    }

    // Streams this connection already has, so the next request for one asks for history only: the API refuses a
    // second subscription to the same stream ("already subscribed") and that would cost an extra round trip.
    liveStreams() {
        if (this.live_streams_api !== api_base.api) {
            this.live_streams_api = api_base.api;
            this.live_streams = new Set();
        }
        return this.live_streams;
    }

    requestTicks(options) {
        const { symbol, granularity, style, count } = options;
        const stream_key = style === 'ticks' ? `ticks:${symbol}` : `candles:${symbol}:${Number(granularity)}`;
        const live_streams = this.liveStreams();
        const is_live = live_streams.has(stream_key);
        const request_object = {
            ticks_history: symbol === 'na' ? 'R_100' : symbol,
            subscribe: 1,
            end: 'latest',
            // Optional history length (the API allows up to 5000); defaults to the engine's 1000.
            count: count ? Math.min(Math.max(Math.floor(Number(count)), 1), 5000) : 1000,
            granularity: granularity ? Number(granularity) : undefined,
            style,
        };
        if (is_live) delete request_object.subscribe;
        return new Promise((resolve, reject) => {
            if (!api_base.api) resolve([]);
            doUntilDone(() => api_base.api.send(request_object), [], api_base)
                .then(r => {
                    live_streams.add(stream_key);
                    if (style === 'ticks') {
                        const ticks = historyToTicks(r.history);

                        this.updateTicksAndCallListeners(symbol, ticks);
                        resolve(ticks);
                    } else {
                        const candles = parseCandles(r.candles);

                        this.updateCandlesAndCallListeners([symbol, Number(granularity)], candles);

                        resolve(candles);
                    }
                })
                .catch(error => {
                    // The API rejects with the response, so the code sits under `error.error`. Deriv's options API
                    // words it "already subscribed".
                    const error_code = error?.error?.code ?? error?.code;
                    const error_message = String(error?.error?.message ?? error?.message ?? '');
                    if (error_code === 'AlreadySubscribed' || /already subscribed/i.test(error_message)) {
                        live_streams.add(stream_key);
                        // Symbol already subscribed on this shared connection — fetch history without subscribe:1
                        const fallback_request = { ...request_object };
                        delete fallback_request.subscribe;
                        return doUntilDone(() => api_base.api.send(fallback_request), [], api_base)
                            .then(r => {
                                if (style === 'ticks') {
                                    const ticks = historyToTicks(r.history);
                                    this.updateTicksAndCallListeners(symbol, ticks);
                                    resolve(ticks);
                                } else {
                                    const candles = parseCandles(r.candles);
                                    this.updateCandlesAndCallListeners([symbol, Number(granularity)], candles);
                                    resolve(candles);
                                }
                            })
                            .catch(fallback_error => {
                                reject(fallback_error);
                            });
                    }
                    if (error?.code === 'InvalidSymbol') {
                        clearAuthData();
                    }
                    reject(error);
                });
        });
    }

    dropLiveStreams(prefix) {
        const live_streams = this.liveStreams();
        [...live_streams].forEach(key => key.startsWith(prefix) && live_streams.delete(key));
    }

    forget = () => {
        return new Promise((resolve, reject) => {
            if (api_base?.api) {
                api_base.api
                    .forgetAll('ticks')
                    .then(() => {
                        this.dropLiveStreams('ticks:');
                        resolve();
                    })
                    .catch(reject);
            } else {
                resolve();
            }
        });
    };

    forgetCandleSubscription = () => {
        return new Promise((resolve, reject) => {
            if (api_base?.api) {
                api_base.api
                    .forgetAll('candles')
                    .then(() => {
                        this.dropLiveStreams('candles:');
                        resolve();
                    })
                    .catch(reject);
            } else {
                resolve();
            }
        });
    };

    unsubscribeFromTicksService() {
        return new Promise((resolve, reject) => {
            this.forget()
                .then(() => {
                    this.forgetCandleSubscription()
                        .then(() => {
                            resolve();
                        })
                        .catch(reject);
                })
                .catch(reject);
            this.ticks_history_promise = null;
        });
    }
}
