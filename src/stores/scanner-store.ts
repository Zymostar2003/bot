import { action, computed, makeObservable, observable, reaction, runInAction } from 'mobx';
import { toast } from 'react-toastify';
import { api_base } from '@/external/bot-skeleton';
import { startSignalBot, TStartMode } from '@/utils/agent/start-signal-bot';
import { DerivStream, fetchHistoryBatch } from '@/utils/deriv-websocket';
import {
    combineRounds,
    SCAN_ROUNDS,
    SCAN_STAGES,
    SCAN_TICKS,
    scanAsset,
    TAssetScan,
} from '@/utils/digit-framework/scanner';
import { getCachedDigitSymbols } from '@/utils/digit-markets';
import { botTickDuration } from '@/utils/rise-fall/bot-tick-duration';
import {
    CONTRACT_TYPES,
    contractsForAsset,
    CT_LABELS,
    CT_NEEDS_PREDICTION,
    DEFAULT_MIN_TICKS,
    FILTER_TAB_CONTRACT_TYPES,
    SCAN_ASSETS,
} from '@/utils/scanner/constants';
import { entryWatchDescription, MAX_WAIT_TICKS } from '@/utils/scanner/entry-point';
import { dsRegime } from '@/utils/scanner/helpers';
import {
    TContractType,
    TDigitPct,
    TEntryWatchState,
    TFullHistoryTick,
    TRegimeCounts,
    TScannerFilterTab,
    TScanResult,
    TScanTrend,
} from '@/utils/scanner/types';
import { PULLBACK_START, pullbackLength, pullbackProgress, pullbackStep } from '@/utils/sequential-analysis/engine';
import { toFullHistoryTicks } from '@/utils/signal-engine/adapters';
import { dPcts } from '@/utils/signal-engine/pro-signal';
import { SCAN_BURST_GAP_S, SCAN_BURST_PIPS, scanBurst, scanDone } from '@/utils/signal-engine/sound';
import { TTick } from '@/utils/signal-engine/types';
import RootStore from './root-store';

type TScanStatus = 'idle' | 'scanning' | 'done' | 'stopped';

// Pace of the visible stages per asset. Every market is scanned SCAN_ROUNDS times on fresh ticks, so with ~15
// markets a scan takes about 10-15 seconds.
const STAGE_MS = 40;
// The scanning sound: a quick burst of pips, then a half-second pause, until the scan ends.
const SCAN_BURST_MS = SCAN_BURST_PIPS * SCAN_BURST_GAP_S * 1000 + 500;

// Extracts the barrier/prediction digit from a scan result — reuses the OU branch's
// already-numeric `barrier` field where present, otherwise falls back to pulling the
// trailing digit out of `dir` (e.g. "MATCH 7", "DIFF 5"), faithfully matching
// _activateResult's own extraction (reference/index-335-black-bars.html, lines 22924-22931:
// `res.dir.match(/\d+/)`, clamped to 0-9). Exported so scanner-live-digits.tsx can highlight
// the same digit its live grid is tracking.
function extractBarrierDigit(result: TScanResult): number | undefined {
    if (result.barrier != null) return result.barrier;
    const match = result.dir.match(/\d+/);
    if (!match) return undefined;
    return Math.max(0, Math.min(9, parseInt(match[0], 10)));
}

/** The result as the pullback rules see it (contract and barrier digit). */
const pullbackCandidate = (result: TScanResult) => ({
    contract: result.ct,
    barrier: extractBarrierDigit(result) ?? null,
});

export default class ScannerStore {
    root_store: RootStore;
    live_stream: DerivStream | null = null;
    entry_stream: DerivStream | null = null;

    // Left over from Scanner's original toolbar-icon/overlay design (superseded — Scanner
    // is now a dashboard tab, mounted/unmounted by Tabs' active-tab switching instead of
    // this flag; see main.tsx's id-scanner entry). Unused, kept intact rather than removed.
    is_open = false;

    active_tab: TScannerFilterTab = 'all';
    min_ticks = DEFAULT_MIN_TICKS;
    status: TScanStatus = 'idle';
    progress = 0;
    progress_text = '';
    received_count = 0;
    total_count = SCAN_ASSETS.length;
    results: TScanResult[] = [];

    // Every asset's best-scoring combo regardless of quality, REJECT included — a superset
    // of `results` (which stays SIGNAL/WATCH only, unchanged from before, so Apply/Dismiss
    // and the risk-disclaimer flow keep working exactly as before). Lets the UI fall back to
    // showing the closest candidates for context when `results` comes back empty, instead of
    // a bare "no signals" message — see scanner-results.tsx's Market Watch fallback.
    all_scored: TScanResult[] = [];

    // Tally of dsRegime() across every scanned asset this scan — new market-context signal,
    // no reference equivalent. See scanner-regime-summary.tsx.
    regime_counts: TRegimeCounts = { quiet: 0, normal: 0, volatile: 0, spiking: 0 };

    // Not observable — internal bookkeeping only (compared against, never rendered directly;
    // the derived `trend` on each TScanResult is what the UI reads). Keyed by asset symbol,
    // not asset+contract-type, since the "best" contract type for an asset can change between
    // scans and what matters is whether that asset is getting hotter or colder overall.
    _previous_scores: Record<string, number> = {};

    // Live digit monitor — new capability, no reference equivalent as a standing panel (the
    // reference's closest analogue, _scLiveValidate's livePcts computation, was one part of
    // the deferred full live-validator engine, gated behind its own dedicated per-signal
    // WebSocket). Tracks a live, continuously-updating rolling window (TicksService.monitor's
    // `[...ticks.slice(1), newTick]` keeps it pinned at the initial fetch size — `count:1000`
    // in ticks_service.js's requestStream, so this is always "last ~1000 ticks") for whichever
    // asset is currently the scan's top result. See scanner-live-digits.tsx.
    live_asset: string | null = null;
    live_tick_history: TTick[] = [];
    live_monitor_key: string | null = null;

    is_confirm_open = false;
    pending_result: TScanResult | null = null;

    // "Find Entry Point" watcher (new capability, faithful port of the reference's deferred
    // Entry Point Engine — see entry-point.ts's header comment). One watch runs at a time,
    // matching the reference's own single-instance _scEntry object.
    entry_watch: TEntryWatchState | null = null;
    _entry_watch_key: string | null = null;

    // Scan sounds (signal-engine/sound.ts): a burst of rising pips every ~0.8s while scanning, a chime when done.
    sound_enabled = false;
    _audio_ctx: AudioContext | null = null;
    _pulse_timer: ReturnType<typeof setInterval> | null = null;

    // Bumped on every scan()/stop() call so in-flight async work from a superseded or
    // stopped scan can recognise itself as stale and become a no-op — the reference relies
    // on aborting/closing its scan-specific WebSocket for the same purpose (reference lines
    // 17071-17092); TicksService's shared connection has no per-scan socket to close, so
    // this token substitutes for that.
    scan_token = 0;

    constructor(root_store: RootStore) {
        makeObservable(this, {
            is_open: observable,
            active_tab: observable,
            min_ticks: observable,
            status: observable,
            progress: observable,
            progress_text: observable,
            received_count: observable,
            total_count: observable,
            results: observable,
            all_scored: observable,
            regime_counts: observable,
            live_asset: observable,
            live_tick_history: observable,
            is_confirm_open: observable,
            pending_result: observable,
            sound_enabled: observable,
            entry_watch: observable,
            is_scanning: computed,
            status_label: computed,
            top_result: computed,
            live_full_history: computed,
            live_digit_pcts: computed,
            entry_watch_description: computed,
            entry_watch_target: computed,
            entry_watch_progress: computed,
            setOpen: action.bound,
            toggle: action.bound,
            setActiveTab: action.bound,
            setMinTicks: action.bound,
            toggleSound: action.bound,
            scan: action.bound,
            stop: action.bound,
            dismissResult: action.bound,
            applyResult: action.bound,
            cancelApply: action.bound,
            confirmApply: action.bound,
            startLiveDigitMonitor: action.bound,
            stopLiveDigitMonitor: action.bound,
            onLiveTicksUpdate: action.bound,
            startEntryWatch: action.bound,
            stopEntryWatch: action.bound,
            onEntryWatchTick: action.bound,
        });
        this.root_store = root_store;

        // Keeps the live digit monitor pointed at whichever asset is currently the scan's
        // top result — switches to a new asset when a fresh scan produces a different
        // leader, stops cleanly when there's nothing to show (idle, or a scan with zero
        // results and zero fallback candidates).
        reaction(
            () => this.top_result?.asset ?? null,
            asset => {
                if (asset) this.startLiveDigitMonitor(asset);
                else this.stopLiveDigitMonitor();
            }
        );
    }

    get is_scanning(): boolean {
        return this.status === 'scanning';
    }

    // The asset currently worth showing live digit data for — the top qualifying result, or
    // (Market Watch fallback) the closest non-qualifying candidate. New capability, no
    // reference equivalent.
    get top_result(): TScanResult | null {
        return this.results[0] ?? this.all_scored[0] ?? null;
    }

    get live_full_history(): TFullHistoryTick[] {
        if (!this.live_asset) return [];
        const pip_size = (api_base.pip_sizes as Record<string, number>)?.[this.live_asset] ?? 2;
        return toFullHistoryTicks(this.live_tick_history, pip_size);
    }

    get live_digit_pcts(): TDigitPct[] {
        return dPcts(this.live_full_history, 1000);
    }

    /** How many ticks in a row against the watched result make its pullback. */
    get entry_watch_target(): number {
        return this.entry_watch ? pullbackLength(pullbackCandidate(this.entry_watch.result)) : 0;
    }

    /** Where the double pullback is now, e.g. "Confirming on EVEN: 1/2". */
    get entry_watch_progress(): string {
        const ew = this.entry_watch;
        if (!ew) return '';
        return pullbackProgress({ ...pullbackCandidate(ew.result), label: ew.result.dir }, ew.pullback);
    }

    get entry_watch_description(): string {
        const result = this.entry_watch?.result;
        return result ? entryWatchDescription(result.ct, pullbackCandidate(result).barrier) : '';
    }

    // Faithful port of the scout-status-badge text states (reference: setBadge calls at
    // lines 16848, 16942, 17093-onward stop handler) — 'Idle' before any scan, 'Scanning…'
    // while a scan is in flight, 'Done' once complete, 'Stopped' after an explicit stop.
    get status_label(): string {
        switch (this.status) {
            case 'scanning':
                return 'Scanning…';
            case 'done':
                return 'Done';
            case 'stopped':
                return 'Stopped';
            default:
                return 'Idle';
        }
    }

    setOpen = (is_open: boolean) => {
        this.is_open = is_open;
        if (!is_open && this.status === 'scanning') this.stop();
    };

    toggle = () => {
        this.setOpen(!this.is_open);
    };

    // Faithful port of _scSetFilter (reference lines 17113-17139) — switching tabs isn't
    // just a display filter over already-fetched results, it stops any running scan and
    // immediately fires a fresh scan scoped to the new tab's contract types (scan() clears
    // `results` itself, synchronously, before its first await). Without this, clicking a tab
    // only changed `active_tab` silently; a scan would only ever pick that up if the user
    // separately pressed "Scan All Assets" again — which is why every tab except the default
    // "All" appeared to do nothing.
    setActiveTab = (active_tab: TScannerFilterTab) => {
        this.active_tab = active_tab;
        if (this.status === 'scanning') this.stop();
        this.scan();
    };

    setMinTicks = (min_ticks: number) => {
        this.min_ticks = min_ticks;
    };

    toggleSound = () => {
        this.sound_enabled = !this.sound_enabled;
    };

    // ── Sound (lazy AudioContext, matching SignalEngineStore.getAudioCtx exactly) ──

    getAudioCtx = (): AudioContext => {
        if (!this._audio_ctx) {
            const AudioCtxCtor =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            this._audio_ctx = new AudioCtxCtor();
        }
        return this._audio_ctx;
    };

    // The scanning sound while a scan runs: a quick burst of rising pips, a half-second pause, repeat.
    startPulse = () => {
        if (this._pulse_timer) return;
        const burst = () => scanBurst(this.getAudioCtx, this.sound_enabled);
        burst();
        this._pulse_timer = setInterval(burst, SCAN_BURST_MS);
    };

    // Faithful port of _scStopPulse (reference lines 16749-16754).
    stopPulse = () => {
        if (this._pulse_timer) {
            clearInterval(this._pulse_timer);
            this._pulse_timer = null;
        }
    };

    // Faithful port of _runScan (reference lines 16814-17069) using dbot's shared
    // TicksService instead of the reference's own dedicated scan WebSocket — see task
    // notes on TicksService.request()'s subscribe-and-cache behaviour making repeat scans
    // resolve instantly.
    scan = async () => {
        if (this.status === 'scanning') return;
        const token = ++this.scan_token;

        this.stopEntryWatch(); // a fresh scan replaces `results`, orphaning any watched result
        this.status = 'scanning';
        this.results = [];
        this.received_count = 0;
        this.total_count = SCAN_ASSETS.length;
        this.progress = 5;
        this.progress_text = 'Requesting all assets…';
        this.startPulse();

        const activeCTs: TContractType[] = FILTER_TAB_CONTRACT_TYPES[this.active_tab] ?? CONTRACT_TYPES;
        // The digit framework reads windows up to 1000 ticks (5000 when Min. ticks allows), plus momentum and a
        // re-check a few ticks earlier, so it never asks for fewer than SCAN_TICKS. Deriv sends at most 5000.
        // (Rise/Fall keeps the sequential engine, which needs fewer.)
        const minTicks = Math.min(5000, Math.max(this.min_ticks || DEFAULT_MIN_TICKS, SCAN_TICKS));

        // Only the assets that can trade one of the picked contracts (no Jump Indices on a digits tab).
        const digit_symbols = getCachedDigitSymbols();
        const scan_assets = SCAN_ASSETS.filter(asset => contractsForAsset(asset, activeCTs, digit_symbols).length);
        // Rise/Fall is scored over the bot's own tick duration: entry T0 against exit TN (utils/rise-fall).
        const rise_fall_ticks = botTickDuration();
        this.total_count = scan_assets.length;

        // Overall progress: each round is a slice of the bar, its fetch the first fifth of the slice.
        const setProgress = (round: number, part: number, text: string) =>
            runInAction(() => {
                this.progress = 5 + (94 * (round - 1 + part)) / SCAN_ROUNDS;
                this.progress_text = text;
            });

        // Every market is scanned SCAN_ROUNDS times, each round on freshly fetched ticks, one market at a time and
        // stage by stage (utils/digit-framework): digit distribution, balance (z-scores), shift and momentum,
        // hot/cold digits and entropy, then the confluence score. A pick only counts as a Signal if it holds across
        // rounds.
        const rounds = new Map<string, (TAssetScan | null)[]>();
        const latest = new Map<string, TFullHistoryTick[]>();
        for (let round = 1; round <= SCAN_ROUNDS; round++) {
            const prefix = `Round ${round}/${SCAN_ROUNDS}`;
            setProgress(round, 0, `${prefix} · Fetching fresh ticks…`);
            // eslint-disable-next-line no-await-in-loop
            const historyMap = await fetchHistoryBatch(
                scan_assets.map(asset => asset.v),
                minTicks,
                {
                    onProgress: (received, total) => {
                        if (token !== this.scan_token) return;
                        runInAction(() => (this.received_count = received));
                        setProgress(
                            round,
                            (0.2 * received) / total,
                            `${prefix} · Received ${received} / ${total} assets…`
                        );
                    },
                }
            );
            if (token !== this.scan_token) return; // superseded by a newer scan() or stop()

            let asset_index = 0;
            for (const asset of scan_assets) {
                asset_index++;
                const asset_cts = contractsForAsset(asset, activeCTs, digit_symbols);
                for (const stage of SCAN_STAGES) {
                    if (token !== this.scan_token) return;
                    setProgress(
                        round,
                        0.2 + (0.8 * asset_index) / scan_assets.length,
                        `${prefix} · ${asset_index}/${scan_assets.length} ${asset.l} · ${stage}…`
                    );
                    // eslint-disable-next-line no-await-in-loop
                    await new Promise(resolve => setTimeout(resolve, STAGE_MS));
                }
                if (token !== this.scan_token) return;

                const rawTicks = historyMap.get(asset.v);
                const pip_size = (api_base.pip_sizes as Record<string, number>)?.[asset.v] ?? 2;
                const hist = rawTicks && rawTicks.length >= SCAN_TICKS ? toFullHistoryTicks(rawTicks, pip_size) : null;
                if (hist) latest.set(asset.v, hist);
                rounds.set(asset.v, [
                    ...(rounds.get(asset.v) ?? []),
                    hist ? scanAsset(hist, asset_cts, { rise_fall_ticks }) : null,
                ]);
            }
        }

        const results: TScanResult[] = [];
        const all_scored: TScanResult[] = [];
        const regime_counts: TRegimeCounts = { quiet: 0, normal: 0, volatile: 0, spiking: 0 };
        const next_scores: Record<string, number> = {};

        for (const asset of scan_assets) {
            const hist = latest.get(asset.v);
            if (!hist) continue;
            regime_counts[dsRegime(hist)]++;

            const found = combineRounds(rounds.get(asset.v) ?? []);
            if (!found) continue;
            const { best, quality, reasons, facts } = found;
            const prev_score = this._previous_scores[asset.v];
            let trend: TScanTrend | undefined;
            if (prev_score !== undefined) {
                if (best.confidence > prev_score + 2) trend = 'up';
                else if (best.confidence < prev_score - 2) trend = 'down';
                else trend = 'flat';
            }
            next_scores[asset.v] = best.confidence;

            const entry: TScanResult = {
                asset: asset.v,
                assetLabel: asset.l,
                ct: best.contract,
                ctLabel: CT_LABELS[best.contract],
                dir: best.label,
                score: best.confidence,
                reasons,
                ticks: hist.length,
                barrier: best.barrier,
                quality,
                trend,
                facts,
            };
            // Same object reference in both arrays on purpose — dismissResult/
            // confirmApply filter by identity, so acting on an entry removes it from
            // both the qualifying list and the Market Watch fallback in one step.
            all_scored.push(entry);
            if (quality !== 'REJECT') results.push(entry);
        }

        results.sort((a, b) => b.score - a.score);
        all_scored.sort((a, b) => b.score - a.score);

        this.stopPulse();
        scanDone(this.getAudioCtx, this.sound_enabled);

        runInAction(() => {
            this.results = results;
            this.all_scored = all_scored;
            this.regime_counts = regime_counts;
            this._previous_scores = next_scores;
            this.status = 'done';
            this.progress = 100;
            this.progress_text = `${results.length} asset${results.length === 1 ? '' : 's'} scanned`;
        });
    };

    stop = () => {
        this.scan_token++;
        this.status = 'stopped';
        this.progress = 0;
        this.progress_text = '';
        this.stopPulse();
    };

    // ── Live digit monitor (new capability, no reference equivalent) ──

    startLiveDigitMonitor = (asset: string) => {
        if (this.live_asset === asset) return;
        this.stopLiveDigitMonitor();
        this.live_asset = asset;
        this.live_stream = new DerivStream({
            symbol: asset,
            tag: 'ScannerLive',
            onTick: (_tick, allTicks) => {
                if (this.live_asset !== asset) return;
                this.onLiveTicksUpdate(allTicks);
            },
        });
        this.live_stream.start();
    };

    stopLiveDigitMonitor = () => {
        if (this.live_stream) {
            this.live_stream.destroy();
            this.live_stream = null;
        }
        this.live_monitor_key = null;
        this.live_asset = null;
        this.live_tick_history = [];
    };

    onLiveTicksUpdate = (ticks: TTick[]) => {
        this.live_tick_history = ticks;
    };

    // ── Find Entry Point (new capability — see entry-point.ts's header comment) ──

    // Faithful port of _scStartEntry (reference lines 21498-21645) using DerivStream
    startEntryWatch = (result: TScanResult) => {
        this.stopEntryWatch();
        // Matches/Differs have no pullback to wait for: straight to the risk check.
        if (!pullbackLength(pullbackCandidate(result))) {
            this.applyResult(result);
            return;
        }

        this.entry_watch = {
            result,
            phase: 'waiting',
            pullbacks: 0,
            pullback: PULLBACK_START,
            digit_hunt_ticks: 0,
            entry_digit: null,
            recent_ticks: [],
            ticks_seen: 0,
        };

        let is_first_batch = true;
        this.entry_stream = new DerivStream({
            symbol: result.asset,
            tag: 'ScannerEntry',
            onTick: (_tick, allTicks) => {
                if (this.entry_watch?.result !== result) return;
                const pip_size = (api_base.pip_sizes as Record<string, number>)?.[result.asset] ?? 2;
                const hist = toFullHistoryTicks(allTicks, pip_size);
                if (is_first_batch) {
                    is_first_batch = false;
                    runInAction(() => {
                        if (this.entry_watch?.result === result) {
                            this.entry_watch.recent_ticks = hist.slice(-12);
                        }
                    });
                    return;
                }
                this.onEntryWatchTick(hist, result);
            },
        });
        this.entry_stream.start();
    };

    // Faithful port of _scStopEntry (reference lines 21647-21663).
    stopEntryWatch = () => {
        if (this.entry_stream) {
            this.entry_stream.destroy();
            this.entry_stream = null;
        }
        this._entry_watch_key = null;
        this.entry_watch = null;
    };

    // Faithful port of the 3-phase state machine inside _scStartEntry's onmessage handler
    // (reference lines 21547-21633): waiting → pullback → digit_hunt → found.
    onEntryWatchTick = (hist: TFullHistoryTick[], result: TScanResult) => {
        const ew = this.entry_watch;
        if (!ew || ew.result !== result) return;
        const tick = hist[hist.length - 1];
        if (!tick) return;

        ew.recent_ticks = hist.slice(-12);
        ew.ticks_seen++;

        if (ew.ticks_seen > MAX_WAIT_TICKS) {
            toast.info(`No entry point found for ${result.assetLabel} — stopped watching.`);
            this.stopEntryWatch();
            return;
        }

        // The double pullback (see pullbackStep): 2 or 3 ticks in a row against the signal (digits that lose it,
        // the barrier digit included; moves the other way for Rise/Fall), 2 on its side, 2 against again, then
        // the options to take it open.
        const is_move = result.ct === 'CALL' || result.ct === 'PUT';
        const sample = is_move ? Math.sign(tick.diff) : tick.digit;
        const step = pullbackStep(pullbackCandidate(result), ew.pullback, sample);
        ew.pullback = step;
        ew.pullbacks = step.against;
        ew.phase = step.against > 0 || step.stage !== 'first' ? 'pullback' : 'waiting';
        if (step.done) {
            ew.phase = 'found';
            // Route through applyResult (the risk check with the three ways to take it) rather than starting
            // anything directly: the watch finds WHEN to enter, the user still decides WHETHER and how.
            this.applyResult(result);
            this.stopEntryWatch();
        }
    };

    dismissResult = (result: TScanResult) => {
        if (this.entry_watch?.result === result) this.stopEntryWatch();
        this.results = this.results.filter(r => r !== result);
        this.all_scored = this.all_scored.filter(r => r !== result);
    };

    // Opens the risk-disclaimer confirm step — the actual apply-to-bot call only happens
    // in confirmApply(), mirroring the reference's window._scout.activate/activateIdx
    // (which always route through _scShowRiskDisclaimer first — reference lines 23033-23053).
    applyResult = (result: TScanResult) => {
        this.pending_result = result;
        this.is_confirm_open = true;
    };

    cancelApply = () => {
        this.is_confirm_open = false;
        this.pending_result = null;
    };

    // Takes the result the way the user picked in the risk check (see utils/agent/start-signal-bot.ts): load the
    // Universal Risk Manager set to the scanned asset, contract and prediction and leave Run to the user (open), run
    // it at once (auto), or run it paced by AI mode (ai).
    confirmApply = (mode: TStartMode = 'open') => {
        const result = this.pending_result;
        this.is_confirm_open = false;
        this.pending_result = null;
        if (!result) return;

        const info = (api_base.active_symbols ?? []).find(
            (item: { symbol?: string }) => item.symbol === result.asset
        ) as { market?: string; submarket?: string } | undefined;
        startSignalBot(
            {
                contract: result.ct,
                barrier: CT_NEEDS_PREDICTION[result.ct] ? (extractBarrierDigit(result) ?? 5) : null,
                label: result.dir,
                symbol: result.asset,
                market: info?.market ?? 'synthetic_index',
                submarket: info?.submarket ?? (result.asset.startsWith('JD') ? 'jump_index' : 'random_index'),
            },
            mode,
            this.root_store
        )
            // No toast when it worked: Bot Builder opens with the bot, and toasts would cover it on a phone.
            .catch(() => toast.error('Could not open the bot in Bot Builder. Please try again.'));

        this.results = this.results.filter(r => r !== result);
        this.all_scored = this.all_scored.filter(r => r !== result);
    };
}
