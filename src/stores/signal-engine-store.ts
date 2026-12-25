import { action, computed, makeObservable, observable, reaction } from 'mobx';
import { api_base } from '@/external/bot-skeleton';
import {
    CONNECTION_STATUS,
    connectionStatus$,
} from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { DerivStream } from '@/utils/deriv-websocket';
import {
    DERIVED_MARKET,
    getFirstSymbolOfMarket,
    getMarketOfSymbol,
    getMarketOptions,
    getSymbolOptions,
} from '@/utils/market-options';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { calcOpenLine, calcRejectionLine, confirmsCross, TCandleLinePoint } from '@/utils/signal-engine/candle-lines';
import { calcGraviton } from '@/utils/signal-engine/graviton';
import {
    cleanLineSettings,
    DEFAULT_LINE_SETTINGS,
    gravitonOptions,
    loadLineSettings,
    pulseOptions,
    saveLineSettings,
    TGravitonSettings,
    TLineSettings,
    TPulseSettings,
} from '@/utils/signal-engine/line-settings';
import { calcPulse } from '@/utils/signal-engine/pulse';
import {
    efficiencyRatio,
    evaluateLastCross,
    regimeOf,
    scoreLines,
    TLineOptions,
    TRegime,
    TSmartSignal,
    TSmartTuning,
    tuneLines,
} from '@/utils/signal-engine/smart-lines';
import {
    TCandle,
    TChartMarker,
    TFullHistoryTick,
    TGravitonPoint,
    TPulsePoint,
    TTick,
} from '@/utils/signal-engine/types';
import { ActiveSymbols } from '@deriv/api-types';
import RootStore from './root-store';

type TIndicatorKey = 'graviton' | 'pulse' | 'rejection' | 'open' | 'trend';

type TIndicatorVisibility = Record<TIndicatorKey, boolean>;

const MAX_CHART_MARKERS = 30;

export default class SignalEngineStore {
    root_store: RootStore;
    stream: DerivStream | null = null;
    connection_subscription: { unsubscribe: () => void } | null = null;
    has_set_initial_symbol = false;
    _stream_pip_size = 2;

    // Epoch of the last closed candle the Smart engine judged, so a cross fires once (plain, not observable).
    _smart_judged_epoch = 0;

    symbol = '';
    market = DERIVED_MARKET;
    granularity = 60;
    tick_history: TTick[] = [];
    candle_history: TCandle[] = [];
    // rejection: the pin bar / doji line; open: its opposite, the 30-minute open average. While either is shown, a
    // cross fires only with price on its side.
    // The trend line only draws (it never confirms a signal), and starts hidden.
    indicator_visibility: TIndicatorVisibility = {
        graviton: true,
        pulse: true,
        rejection: true,
        open: true,
        trend: false,
    };
    // Graviton and Pulse settings (⚙ on the chart), kept on this device.
    line_settings: TLineSettings = loadLineSettings();

    // Asset picker options — a local observable copy of every active symbol (all markets, as on Charts)
    available_symbols: ActiveSymbols = [];

    chart_markers: TChartMarker[] = [];
    // Smart PULSE × GRAVITON (utils/signal-engine/smart-lines.ts): tuned line settings for this market,
    // the market regime, and the last cross it judged (fired or skipped).
    smart_tuning: TSmartTuning | null = null;
    smart_regime: TRegime | null = null;
    last_smart_signal: TSmartSignal | null = null;

    constructor(root_store: RootStore) {
        makeObservable(this, {
            symbol: observable,
            market: observable,
            granularity: observable,
            tick_history: observable,
            candle_history: observable,
            indicator_visibility: observable,
            line_settings: observable.ref,
            line_options: computed,
            setLineAuto: action.bound,
            updateGravitonSetting: action.bound,
            updatePulseSetting: action.bound,
            resetLineSettings: action.bound,
            chart_markers: observable,
            smart_tuning: observable.ref,
            smart_regime: observable,
            last_smart_signal: observable.ref,
            closed_candles_key: computed,
            runSmartLines: action,
            resetSmartLines: action,
            available_symbols: observable,
            full_history: computed,
            graviton_data: computed,
            pulse_data: computed,
            rejection_data: computed,
            open_data: computed,
            market_options: computed,
            symbol_options: computed,
            setSymbol: action.bound,
            setMarket: action.bound,
            setGranularity: action.bound,
            setAvailableSymbols: action.bound,
            toggleIndicator: action.bound,
            onTick: action,
            onTicksUpdate: action,
            onCandle: action,
            onCandlesUpdate: action,
            initDefaultSymbol: action,
            fireCrossSignal: action,
        });

        this.root_store = root_store;

        // Auto-connect and start streaming directly via DerivStream
        this.initDefaultSymbol();
        this.startMonitoring();
        this.loadAvailableSymbols();

        this.connection_subscription = connectionStatus$.subscribe(status => {
            if (status === CONNECTION_STATUS.OPENED) {
                this.initDefaultSymbol();
                this.startMonitoring();
                this.loadAvailableSymbols();
            }
        });

        // Follow the market picked in the Bot Builder's Trade parameters block, the same way the
        // Charts tab does (DashboardStore.setBotBuilderSymbol).
        reaction(
            () => this.root_store.dashboard?.bot_builder_symbol,
            bot_builder_symbol => {
                if (bot_builder_symbol) this.setSymbol(bot_builder_symbol);
            }
        );

        // Smart PULSE × GRAVITON: re-tune the lines and judge the cross once per closed candle
        // (not on every tick of the forming candle, so signals can't appear and vanish).
        reaction(
            () => this.closed_candles_key,
            () => this.runSmartLines()
        );

        // New Graviton or Pulse settings: save them and re-tune (once the sliders settle).
        reaction(
            () => this.line_settings,
            settings => saveLineSettings(settings)
        );
        reaction(
            () => this.line_settings,
            () => this.runSmartLines(),
            { delay: 300 }
        );
    }

    // ── Derived indicator data (pure calc — safe as MobX computed) ──

    get pip_size(): number {
        return (api_base.pip_sizes as Record<string, number>)?.[this.symbol] ?? this._stream_pip_size ?? 2;
    }

    get full_history(): TFullHistoryTick[] {
        return toFullHistoryTicks(this.tick_history, this.pip_size);
    }

    // Drawn with the settings the Smart engine tuned for this market (the reference's until it has enough data).
    // With auto-tune on, the slow period and the Pulse period are the Smart engine's pick (the trader's until it
    // has one); every other setting is the trader's.
    get graviton_data(): TGravitonPoint[] {
        const { auto, graviton } = this.line_settings;
        const slow = auto ? (this.smart_tuning?.config.graviton_max ?? graviton.slow) : graviton.slow;
        return calcGraviton(this.candle_history, gravitonOptions(graviton, slow));
    }

    get pulse_data(): TPulsePoint[] {
        const { auto, pulse } = this.line_settings;
        const period = auto ? (this.smart_tuning?.config.pulse_period ?? pulse.period) : pulse.period;
        return calcPulse(this.candle_history, pulseOptions(pulse, period));
    }

    // Pin bar / doji rejection line and the 30-minute open average (utils/signal-engine/candle-lines.ts).
    get rejection_data(): TCandleLinePoint[] {
        return calcRejectionLine(this.candle_history);
    }

    get open_data(): TCandleLinePoint[] {
        return calcOpenLine(this.candle_history, this.granularity);
    }

    // The trader's settings for the Smart engine, besides the two periods it tunes.
    get line_options(): TLineOptions {
        const { graviton, pulse } = this.line_settings;
        return {
            graviton: { n_min: graviton.fast, smoothing: graviton.smoothing, fractal_window: graviton.fractal_window },
            pulse: { smoothing: pulse.smoothing, momentum: pulse.momentum, lead: pulse.lead },
        };
    }

    // Changes only when a candle closes (the last candle in candle_history is still forming).
    get closed_candles_key(): string {
        const closed = this.candle_history.length - 1;
        if (closed < 1) return '';
        return `${this.symbol}|${this.granularity}|${this.candle_history[closed - 1].epoch}`;
    }

    runSmartLines = () => {
        const closed = this.candle_history.slice(0, -1);
        if (closed.length < 60) {
            this.smart_tuning = null;
            this.smart_regime = null;
            return;
        }
        const { auto, graviton: own_graviton, pulse: own_pulse } = this.line_settings;
        const options = this.line_options;
        // Auto: the Smart engine picks the periods. Manual: it scores the trader's own, for the confidence.
        const tuning = auto
            ? tuneLines(closed, this.smart_tuning?.config, options)
            : scoreLines(closed, { pulse_period: own_pulse.period, graviton_max: own_graviton.slow }, options);
        this.smart_tuning = tuning;
        this.smart_regime = regimeOf(efficiencyRatio(closed));

        const last = closed[closed.length - 1];
        if (last.epoch === this._smart_judged_epoch) return;
        this._smart_judged_epoch = last.epoch;
        const graviton = calcGraviton(closed, { ...options.graviton, n_max: tuning.config.graviton_max });
        const pulse = calcPulse(closed, { ...options.pulse, period: tuning.config.pulse_period });
        const judged = evaluateLastCross(closed, graviton, pulse, tuning);
        if (!judged) return;
        const signal = this.confirmWithCandleLines(judged, closed);
        this.last_smart_signal = signal;
        if (signal.fired) this.fireCrossSignal(signal.dir, +last.close, signal.confidence, last.epoch);
    };

    // Each candle line that's shown must agree: a cross up needs the close above it, a cross down below it.
    confirmWithCandleLines = (signal: TSmartSignal, closed: TCandle[]): TSmartSignal => {
        if (!signal.fired) return signal;
        const close = +closed[closed.length - 1].close;
        const lines = [
            { shown: this.indicator_visibility.rejection, calc: calcRejectionLine, name: 'pin bar / doji line' },
            {
                shown: this.indicator_visibility.open,
                calc: (candles: TCandle[]) => calcOpenLine(candles, this.granularity),
                name: '30-minute open average',
            },
        ];
        for (const { shown, calc, name } of lines) {
            if (!shown) continue;
            const line = calc(closed);
            if (!confirmsCross(signal.dir, close, line[line.length - 1]?.value)) {
                return { ...signal, fired: false, reason: `Price on the wrong side of the ${name}` };
            }
        }
        return signal;
    };

    resetSmartLines = () => {
        this.smart_tuning = null;
        this.smart_regime = null;
        this.last_smart_signal = null;
        this._smart_judged_epoch = 0;
        this.chart_markers = [];
    };

    // Market dropdown options: every market Charts offers, Derived first.
    get market_options() {
        return getMarketOptions(this.available_symbols);
    }

    // Asset dropdown options for the selected market, grouped by submarket (e.g. "Continuous
    // Indices", "Major Pairs") — SelectNative groups automatically via each item's `group` field.
    get symbol_options() {
        return getSymbolOptions(this.available_symbols, this.market);
    }

    // Faithful port of _fireGravitonPulseSignal's marker logic (reference lines 5996-6018).
    // The reference also guards a call to `_tpBeep`, but that function is never actually
    // defined anywhere in the reference app — the `typeof _tpBeep==='function'` check
    // always fails, so it's a no-op in practice and is not ported.
    fireCrossSignal = (signal: 'BUY' | 'SELL', price: number, confidence?: number, time?: number) => {
        const marker: TChartMarker = {
            time: time ?? this.pulse_data[this.pulse_data.length - 1]?.time ?? 0,
            position: signal === 'BUY' ? 'belowBar' : 'aboveBar',
            color: signal === 'BUY' ? '#00e676' : '#ff5252',
            shape: signal === 'BUY' ? 'arrowUp' : 'arrowDown',
            text: confidence === undefined ? signal : `${signal} ${Math.round(confidence * 100)}%`,
        };
        const next = [...this.chart_markers, marker];
        this.chart_markers = next.length > MAX_CHART_MARKERS ? next.slice(-MAX_CHART_MARKERS) : next;
        // eslint-disable-next-line no-console
        console.log('[CROSS]', `${signal === 'BUY' ? '▲' : '▼'} PULSE × GRAVITON ${signal} @ ${price.toFixed(2)}`);
    };

    // ── WebSocket wiring (from step a, unchanged) ──

    initDefaultSymbol = () => {
        if (this.has_set_initial_symbol && this.symbol) return;
        const { chart_store } = this.root_store;
        if (chart_store?.symbol) {
            this.symbol = chart_store.symbol;
        } else if (this.available_symbols.length) {
            this.symbol = this.available_symbols[0].symbol;
        } else {
            this.symbol = 'R_50';
        }
        this.has_set_initial_symbol = true;
    };

    // Load every active symbol (all markets, as on Charts)
    loadAvailableSymbols = async () => {
        if (api_base.has_active_symbols && (api_base.active_symbols as any[])?.length) {
            this.setAvailableSymbols((api_base.active_symbols ?? []) as ActiveSymbols);
            return;
        }

        if (!this.stream) {
            this.stream = new DerivStream({
                tag: 'SignalEngine',
            });
        }
        this.stream.requestActiveSymbols(symbols => {
            this.setAvailableSymbols((symbols || []) as ActiveSymbols);
        });
    };

    startMonitoring = () => {
        if (!this.symbol) return;
        if (!this.stream) {
            this.stream = new DerivStream({
                tag: 'SignalEngine',
            });
        }

        const symbol = this.symbol;
        const granularity = this.granularity;

        this.stream.subscribeTicks(
            symbol,
            (tick, pips) => {
                if (this.symbol !== symbol) return;
                this.onTick(tick, pips);
            },
            (ticks, pips) => {
                if (this.symbol !== symbol) return;
                this.onTicksUpdate(ticks, pips);
            }
        );

        this.stream.subscribeCandles(
            symbol,
            granularity,
            candle => {
                if (this.symbol !== symbol || this.granularity !== granularity) return;
                this.onCandle(candle);
            },
            candles => {
                if (this.symbol !== symbol || this.granularity !== granularity) return;
                this.onCandlesUpdate(candles);
            }
        );

        // eslint-disable-next-line no-console
        console.log('[SignalEngineStore] stream monitoring started', {
            symbol: this.symbol,
            granularity: this.granularity,
        });
    };

    stopMonitoring = () => {
        if (this.stream) {
            this.stream.unsubscribe('all');
        }
    };

    onTick = (tick: TTick, pips?: number) => {
        if (pips && pips !== this._stream_pip_size) {
            this._stream_pip_size = pips;
        }
        const last = this.tick_history[this.tick_history.length - 1];
        if (last && last.epoch >= tick.epoch) return;
        this.tick_history = [...this.tick_history.slice(-999), tick];
    };

    onTicksUpdate = (ticks: TTick[], pips?: number) => {
        if (pips && pips !== this._stream_pip_size) {
            this._stream_pip_size = pips;
        }
        this.tick_history = ticks.slice(-1000);
        // eslint-disable-next-line no-console
        console.log('[SignalEngineStore] tick batch', this.symbol, ticks.length);
    };

    onCandle = (candle: TCandle) => {
        const last = this.candle_history[this.candle_history.length - 1];
        if (last && last.epoch === candle.epoch) {
            this.candle_history = [...this.candle_history.slice(0, -1), candle];
        } else if (!last || candle.epoch > last.epoch) {
            this.candle_history = [...this.candle_history.slice(-1499), candle];
        }
    };

    onCandlesUpdate = (candles: TCandle[]) => {
        this.candle_history = candles.slice(-1500);
        // eslint-disable-next-line no-console
        console.log('[SignalEngineStore] candle batch', this.symbol, this.granularity, candles.length);
    };

    setSymbol = (symbol: string) => {
        if (!symbol || symbol === this.symbol) return;
        this.symbol = symbol;
        this.market = getMarketOfSymbol(this.available_symbols, symbol) ?? this.market;
        this.tick_history = [];
        this.candle_history = [];
        this.resetSmartLines();
        this.startMonitoring();
    };

    setGranularity = (granularity: number) => {
        if (granularity === this.granularity) return;
        this.granularity = granularity;
        this.candle_history = [];
        this.resetSmartLines();
        if (this.stream && this.symbol) {
            const symbol = this.symbol;
            this.stream.subscribeCandles(
                symbol,
                granularity,
                candle => {
                    if (this.symbol !== symbol || this.granularity !== granularity) return;
                    this.onCandle(candle);
                },
                candles => {
                    if (this.symbol !== symbol || this.granularity !== granularity) return;
                    this.onCandlesUpdate(candles);
                }
            );
        }
    };

    setAvailableSymbols = (available_symbols: ActiveSymbols) => {
        this.available_symbols = available_symbols;
        this.market = getMarketOfSymbol(available_symbols, this.symbol) ?? this.market;
    };

    // Switching market keeps the current asset if it belongs to the new market, otherwise
    // jumps to that market's first asset (so there's always a live asset selected).
    setMarket = (market: string) => {
        if (!market || market === this.market) return;
        this.market = market;
        if (getMarketOfSymbol(this.available_symbols, this.symbol) !== market) {
            const first = getFirstSymbolOfMarket(this.available_symbols, market);
            if (first) this.setSymbol(first);
        }
    };

    setLineAuto = (auto: boolean) => {
        this.line_settings = { ...this.line_settings, auto };
    };

    updateGravitonSetting = (key: keyof TGravitonSettings, value: number) => {
        const graviton = { ...this.line_settings.graviton, [key]: value };
        // Keep the slowest period at least the fastest, whichever one moved.
        if (key === 'fast' && graviton.fast > graviton.slow) graviton.slow = graviton.fast;
        this.line_settings = cleanLineSettings({ ...this.line_settings, graviton });
    };

    updatePulseSetting = (key: keyof TPulseSettings, value: number) => {
        this.line_settings = cleanLineSettings({
            ...this.line_settings,
            pulse: { ...this.line_settings.pulse, [key]: value },
        });
    };

    resetLineSettings = () => {
        this.line_settings = cleanLineSettings(DEFAULT_LINE_SETTINGS);
    };

    toggleIndicator = (which: TIndicatorKey) => {
        this.indicator_visibility[which] = !this.indicator_visibility[which];
    };
}
