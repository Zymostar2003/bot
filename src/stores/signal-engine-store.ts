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
import { candleLines, readCandles, TCandleLinePoint, TCandleReport, WARMUP } from '@/utils/signal-engine/candle-reader';
import { dojiFrameCandles, TDojiFrameCandle } from '@/utils/signal-engine/doji-frames';
import { dojiContext } from '@/utils/signal-engine/doji-zones';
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
import { consecDir, createHysteresisState, proSignal } from '@/utils/signal-engine/pro-signal';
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
import { beepSignal } from '@/utils/signal-engine/sound';
import {
    TCandle,
    TChartMarker,
    TCrossSignal,
    TFullHistoryTick,
    TGravitonPoint,
    THysteresisState,
    TIndicatorBias,
    TProSignalResult,
    TPulsePoint,
    TTick,
    TVfpiResult,
} from '@/utils/signal-engine/types';
import { calcVFPI, getIndicatorBias } from '@/utils/signal-engine/vfpi';
import { ActiveSymbols } from '@deriv/api-types';
import RootStore from './root-store';

type TIndicatorKey = 'vfpi' | 'graviton' | 'pulse' | 'doji' | 'candles';

type TIndicatorVisibility = Record<TIndicatorKey, boolean>;

type TIndicatorSettings = {
    sig_strong: number;
    sig_confirmed: number;
    sig_noise_floor: number;
    vfpi_sig_conf: number;
};

// Faithful defaults from the reference app's IS_DEF (index-335-black-bars.html, line 7946).
const DEFAULT_INDICATOR_SETTINGS: TIndicatorSettings = {
    sig_strong: 72,
    sig_confirmed: 50,
    sig_noise_floor: 30,
    vfpi_sig_conf: 52,
};

const MAX_CHART_MARKERS = 30;

export default class SignalEngineStore {
    root_store: RootStore;
    stream: DerivStream | null = null;
    connection_subscription: { unsubscribe: () => void } | null = null;
    has_set_initial_symbol = false;
    _stream_pip_size = 2;

    // Algorithmic memory that the ported functions mutate — kept as plain (non-observable)
    // fields, matching the reference's module-global _lastCrossSignal / _iframeSigState /
    // lastSignalPlay / audioCtx. Their effects surface via the observable fields below.
    // Epoch of the last closed candle the Smart engine judged, so a cross fires once.
    _smart_judged_epoch = 0;
    _hysteresis_state: THysteresisState = createHysteresisState();
    _last_signal_play = '';
    _audio_ctx: AudioContext | null = null;

    symbol = '';
    market = DERIVED_MARKET;
    granularity = 60;
    tick_history: TTick[] = [];
    candle_history: TCandle[] = [];
    indicator_settings: TIndicatorSettings = { ...DEFAULT_INDICATOR_SETTINGS };
    indicator_visibility: TIndicatorVisibility = { vfpi: true, graviton: true, pulse: true, doji: true, candles: true };
    // Graviton and Pulse settings (⚙ on the chart), kept on this device.
    line_settings: TLineSettings = loadLineSettings();
    sound_enabled = false;
    is_subscribed = false;
    network_latency = 0;
    network_strength: 1 | 2 | 3 | 4 = 4;

    // Asset picker options — a local observable copy of every active symbol (all markets, as on Charts)
    available_symbols: ActiveSymbols = [];

    // Written by the reaction watching vfpi_results, mirroring the reference's
    // _lastVfpiValue: it's "sticky" — it only updates when calcVFPI returns a non-empty
    // result, so a momentary gap (e.g. too few candles) doesn't reset bias to neutral.
    last_vfpi_value = 0;

    cross_signal: TCrossSignal = null;
    chart_markers: TChartMarker[] = [];
    // Smart PULSE × GRAVITON (utils/signal-engine/smart-lines.ts): tuned line settings for this market,
    // the market regime, and the last cross it judged (fired or skipped).
    smart_tuning: TSmartTuning | null = null;
    smart_regime: TRegime | null = null;
    last_smart_signal: TSmartSignal | null = null;
    pro_signal: TProSignalResult | null = null;
    // Candle Reader (utils/signal-engine/candle-reader.ts): its two lines' crosses on the closed candles, each
    // judged in its context, and the newest candle's read.
    candle_report: TCandleReport | null = null;

    constructor(root_store: RootStore) {
        makeObservable(this, {
            symbol: observable,
            market: observable,
            granularity: observable,
            tick_history: observable,
            candle_history: observable,
            indicator_settings: observable,
            indicator_visibility: observable,
            line_settings: observable.ref,
            line_options: computed,
            setLineAuto: action.bound,
            updateGravitonSetting: action.bound,
            updatePulseSetting: action.bound,
            resetLineSettings: action.bound,
            sound_enabled: observable,
            is_subscribed: observable,
            network_latency: observable,
            network_strength: observable,
            last_vfpi_value: observable,
            cross_signal: observable,
            chart_markers: observable,
            smart_tuning: observable.ref,
            smart_regime: observable,
            last_smart_signal: observable.ref,
            closed_candles_key: computed,
            runSmartLines: action,
            resetSmartLines: action,
            pro_signal: observable,
            candle_report: observable.ref,
            candle_lines: computed,
            candle_markers: computed,
            runCandleReader: action,
            resetCandleReader: action,
            available_symbols: observable,
            full_history: computed,
            graviton_data: computed,
            pulse_data: computed,
            doji_frame_candles: computed,
            vfpi_results: computed,
            vfpi_bias: computed,
            rf_gating: computed,
            market_options: computed,
            symbol_options: computed,
            setSymbol: action.bound,
            setMarket: action.bound,
            setGranularity: action.bound,
            setAvailableSymbols: action.bound,
            setNetworkStats: action.bound,
            updateIndicatorSetting: action.bound,
            resetIndicatorSettings: action.bound,
            toggleIndicator: action.bound,
            toggleSound: action.bound,
            onTick: action,
            onTicksUpdate: action,
            onCandle: action,
            onCandlesUpdate: action,
            setSubscribed: action,
            initDefaultSymbol: action,
            setLastVfpiValue: action,
            setProSignal: action,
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

        // _lastVfpiValue is "sticky" in the reference (only updateVFP's non-empty branch
        // writes it) — replicated here instead of as a plain `computed` (see field comment).
        reaction(
            () => this.vfpi_results,
            results => {
                const last = results[results.length - 1];
                if (last) this.setLastVfpiValue(last.vfpi);
            }
        );

        // Smart PULSE × GRAVITON: re-tune the lines and judge the cross once per closed candle
        // (not on every tick of the forming candle, so signals can't appear and vanish).
        reaction(
            () => this.closed_candles_key,
            () => this.runSmartLines()
        );
        reaction(
            () => this.closed_candles_key,
            () => this.runCandleReader()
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

        // Faithful port of proSignal()'s call site (renderRF, reference line 7206) — it's
        // one confluence engine computing rf/eo/ou/diff/mtch together, so it recomputes
        // whenever the tick history or VFPI bias changes, not just when the RF tab is open.
        reaction(
            () => ({ fullHistory: this.full_history, bias: this.vfpi_bias }),
            ({ fullHistory, bias }) => {
                const result = proSignal(fullHistory, this.candle_history, bias, this._hysteresis_state);
                this.setProSignal(result);
            }
        );

        // Faithful port of `if(hasSig && sigType) beepSignal(sigType);` (renderRF,
        // reference line 7214) — fires only when rf_gating.sigType actually changes,
        // which combined with beepSignal's own lastSignalPlay de-dupe matches the
        // reference's "don't re-beep on every render" behavior.
        reaction(
            () => this.rf_gating.sigType,
            sigType => {
                if (!sigType) return;
                this._last_signal_play = beepSignal(
                    this.getAudioCtx,
                    this.sound_enabled,
                    sigType,
                    this._last_signal_play
                );
            }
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

    // The trader's settings for the Smart engine, besides the two periods it tunes.
    get line_options(): TLineOptions {
        const { graviton, pulse } = this.line_settings;
        return {
            graviton: { n_min: graviton.fast, smoothing: graviton.smoothing, fractal_window: graviton.fractal_window },
            pulse: { smoothing: pulse.smoothing, momentum: pulse.momentum, lead: pulse.lead },
        };
    }

    // The doji table: the candle forming now on every frame (5m to 1h) the chart's time frame can build.
    get doji_frame_candles(): TDojiFrameCandle[] {
        return dojiFrameCandles(this.candle_history, this.granularity);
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
        const signal = evaluateLastCross(closed, graviton, pulse, tuning);
        if (!signal) return;
        this.last_smart_signal = signal;
        if (signal.fired) this.fireCrossSignal(signal.dir, +last.close, signal.confidence, last.epoch);
    };

    // Judges the Candle Reader's signals (crosses and doji breakouts) once per closed candle.
    runCandleReader = () => {
        const closed = this.candle_history.slice(0, -1);
        this.candle_report = closed.length ? readCandles(closed, { granularity: this.granularity }) : null;
    };

    // The Candle Reader's fast and slow lines, the forming candle included so they move with it.
    get candle_lines(): { fast: TCandleLinePoint[]; slow: TCandleLinePoint[] } {
        const candles = this.candle_history;
        const { fast, slow } = candleLines(candles, undefined, dojiContext(candles, this.granularity));
        const points = (values: number[]) =>
            values.slice(WARMUP).map((value, k) => ({ time: candles[k + WARMUP].epoch, value }));
        return { fast: points(fast), slow: points(slow) };
    }

    // A marker for each signal that fired (each judged only on the signals before it): a circle for a cross of
    // the two lines, a square for a doji breakout.
    get candle_markers(): TChartMarker[] {
        return (this.candle_report?.signals ?? [])
            .filter(signal => signal.fired)
            .slice(-MAX_CHART_MARKERS)
            .map((signal): TChartMarker => {
                const rise = signal.dir === 'RISE';
                const breakout = signal.kind === 'breakout';
                return {
                    time: signal.time,
                    position: rise ? 'belowBar' : 'aboveBar',
                    color: breakout ? '#a21caf' : rise ? '#2563eb' : '#db2777',
                    shape: breakout ? 'square' : 'circle',
                    text: `${breakout ? 'DOJI ' : ''}${rise ? '▲' : '▼'} ${Math.round(signal.confidence * 100)}%`,
                };
            });
    }

    resetCandleReader = () => {
        this.candle_report = null;
    };

    resetSmartLines = () => {
        this.smart_tuning = null;
        this.smart_regime = null;
        this.last_smart_signal = null;
        this._smart_judged_epoch = 0;
        this.chart_markers = [];
    };

    get vfpi_results(): TVfpiResult[] {
        return calcVFPI(this.candle_history, this.indicator_settings.vfpi_sig_conf);
    }

    get vfpi_bias(): TIndicatorBias {
        return getIndicatorBias(this.last_vfpi_value);
    }

    // Faithful port of renderRF's riseReady/fallReady/hasSig/sigType gating
    // (reference lines 7136-7142).
    get rf_gating() {
        const cd = consecDir(this.full_history, this.candle_history);
        const bias = this.vfpi_bias;
        const biasBoostRise = bias === 'bull' ? 1 : bias === 'bear' ? -1 : 0;
        const rCnt = cd.rise;
        const fCnt = cd.fall;
        const riseReady = rCnt >= 3 && biasBoostRise >= 0;
        const fallReady = fCnt >= 3 && biasBoostRise <= 0;
        const hasSig = riseReady || fallReady;
        const sigType: 'RISE' | 'FALL' | null = riseReady ? 'RISE' : fallReady ? 'FALL' : null;
        return { rCnt, fCnt, riseReady, fallReady, hasSig, sigType, bias };
    }

    // Market dropdown options: every market Charts offers, Derived first.
    get market_options() {
        return getMarketOptions(this.available_symbols);
    }

    // Asset dropdown options for the selected market, grouped by submarket (e.g. "Continuous
    // Indices", "Major Pairs") — SelectNative groups automatically via each item's `group` field.
    get symbol_options() {
        return getSymbolOptions(this.available_symbols, this.market);
    }

    // ── Sound (lazy AudioContext, matching the reference's beep()) ──

    getAudioCtx = (): AudioContext => {
        if (!this._audio_ctx) {
            const AudioCtxCtor =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            this._audio_ctx = new AudioCtxCtor();
        }
        return this._audio_ctx;
    };

    // ── Crossover / pro-signal side-effect setters (called from the reactions above) ──

    setLastVfpiValue = (value: number) => {
        this.last_vfpi_value = value;
    };

    setProSignal = (result: TProSignalResult | null) => {
        this.pro_signal = result;
    };

    // Faithful port of _fireGravitonPulseSignal's marker logic (reference lines 5996-6018).
    // The reference also guards a call to `_tpBeep`, but that function is never actually
    // defined anywhere in the reference app — the `typeof _tpBeep==='function'` check
    // always fails, so it's a no-op in practice and is not ported.
    fireCrossSignal = (signal: 'BUY' | 'SELL', price: number, confidence?: number, time?: number) => {
        this.cross_signal = signal;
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
                callbacks: {
                    onLatency: (latencyMs, strength) => this.setNetworkStats(latencyMs, strength),
                },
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
                callbacks: {
                    onLatency: (latencyMs, strength) => this.setNetworkStats(latencyMs, strength),
                },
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

        this.setSubscribed(true);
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
        this.setSubscribed(false);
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

    setNetworkStats = (latency: number, strength: 1 | 2 | 3 | 4) => {
        this.network_latency = latency;
        this.network_strength = strength;
    };

    setSubscribed = (is_subscribed: boolean) => {
        this.is_subscribed = is_subscribed;
    };

    setSymbol = (symbol: string) => {
        if (!symbol || symbol === this.symbol) return;
        this.symbol = symbol;
        this.market = getMarketOfSymbol(this.available_symbols, symbol) ?? this.market;
        this.tick_history = [];
        this.candle_history = [];
        this.resetSmartLines();
        this.resetCandleReader();
        this.startMonitoring();
    };

    setGranularity = (granularity: number) => {
        if (granularity === this.granularity) return;
        this.granularity = granularity;
        this.candle_history = [];
        this.resetSmartLines();
        this.resetCandleReader();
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

    // Faithful port of the reference app's isUpdate ordering-enforcement
    // (index-335-black-bars.html, lines 7993-8006): noise-floor < confirmed < strong.
    updateIndicatorSetting = (key: keyof TIndicatorSettings, value: number) => {
        this.indicator_settings[key] = value;
        if (this.indicator_settings.sig_noise_floor >= this.indicator_settings.sig_confirmed) {
            this.indicator_settings.sig_confirmed = this.indicator_settings.sig_noise_floor + 5;
        }
        if (this.indicator_settings.sig_confirmed >= this.indicator_settings.sig_strong) {
            this.indicator_settings.sig_strong = this.indicator_settings.sig_confirmed + 5;
        }
    };

    resetIndicatorSettings = () => {
        this.indicator_settings = { ...DEFAULT_INDICATOR_SETTINGS };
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

    toggleSound = () => {
        this.sound_enabled = !this.sound_enabled;
    };
}
