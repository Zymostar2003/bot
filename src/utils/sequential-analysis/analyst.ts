// The Agent's analyst: runs one pass of the analysis (utils/digit-framework/market-report.ts: the digit framework for
// digit contracts, the sequential engine for Rise/Fall) one stage at a time, in the open, on every new tick, and walks
// a signal through its lifecycle:
//
//   warming     collecting the first 1000 ticks
//   analysing   repeated passes: distribution → balance → shift → hot/cold → confluence → validation
//   pullback    a validated signal waits for its double pullback (see pullbackStep): 2-3 ticks in a row against
//               it, 2 on its side, then 2 against again. Matches/Differs skip it and go straight to ready.
//   ready       entry window: the pullback is in, enter now; expires after READY_TICKS ticks
//
// The session is an external store (subscribe / get) so React reads it with useSyncExternalStore.
//
// The record scores each entry the way its contract settles. A digit pick: the digit of the next tick. A Rise/Fall
// pick: the price is locked when the entry window opens (T0), N more ticks are counted (T1..TN) and the exit TN is
// compared with T0 (utils/rise-fall/settlement.ts; a tie loses). N is the bot's tick duration (riseFallTicks).
// The pullback before an entry still reads one-tick moves: it is an entry gate, not an outcome.

import { analyseMarket, stillHolds, TMarketReport } from '@/utils/digit-framework/market-report';
import { riseFallOutcome } from '@/utils/rise-fall/settlement';
import {
    PULLBACK_START,
    pullbackLength,
    pullbackStep,
    TPullback,
    TSeqCandidate,
    TSeqFamily,
    winsSample,
} from './engine';

export type TAnalystPhase = 'warming' | 'analysing' | 'pullback' | 'ready';

/** The visible steps of one pass, in order. */
export const ANALYST_STEPS = ['distribution', 'balance', 'shift', 'hotcold', 'confluence', 'validation'] as const;
export type TAnalystStep = (typeof ANALYST_STEPS)[number];

export const VALIDATION_PASSES = 2; // consecutive passes the same pick needs before it is a signal
export const READY_TICKS = 5; // ticks the entry window stays open
export const PULLBACK_TIMEOUT = 60; // ticks to wait for the double pullback before the signal is dropped
export const STEP_MS = 450; // pace of the visible steps

export type TAnalystSignal = TSeqCandidate & {
    confidence: number;
    /** z-score of its long-window share. */
    z: number;
};

export type TAnalystState = {
    symbol: string;
    phase: TAnalystPhase;
    samples: number;
    /** Pass number since the asset was picked. */
    cycle: number;
    /** How many steps of the current pass are done (0-6); the step at this index is running. */
    step: number;
    report: TMarketReport | null;
    /** The pick under validation and how many passes in a row it has held. */
    validating: { label: string; passes: number } | null;
    signal: TAnalystSignal | null;
    pullback: TPullback & { waited: number };
    /** Ticks left in the entry window. */
    ready_left: number;
    /** Why the last signal ended, shown until the next one. */
    last_end: 'expired' | 'invalidated' | 'timeout' | null;
    /** How each entry did, settled like its contract: the next digit, or Rise/Fall N ticks after the entry price. */
    record: { wins: number; losses: number };
    /** The Rise/Fall tick duration (N) the last pass analysed and new entries are scored with. */
    rise_fall_ticks: number;
};

type TTimer = ReturnType<typeof setTimeout>;

const initial = (symbol: string): TAnalystState => ({
    symbol,
    phase: 'warming',
    samples: 0,
    cycle: 0,
    step: 0,
    report: null,
    validating: null,
    signal: null,
    pullback: { ...PULLBACK_START, waited: 0 },
    ready_left: 0,
    last_end: null,
    record: { wins: 0, losses: 0 },
    rise_fall_ticks: 1,
});

const isMove = (c: Pick<TSeqCandidate, 'contract'>) => c.contract === 'CALL' || c.contract === 'PUT';

/** The tick count a Rise/Fall entry is held for; anything but a whole number from 1 up means 1. */
const cleanTicks = (n: unknown) => {
    const v = Math.floor(Number(n));
    return Number.isFinite(v) && v >= 1 ? v : 1;
};

/** An entry waiting for its result. */
type TScoring = {
    signal: TAnalystSignal;
    /** Rise/Fall: the price and time of the entry tick (T0), and how many ticks after it the exit is (N). */
    entry_price: number | null;
    entry_time: number | null;
    tick_count: number;
    /** Ticks seen since the entry, for a feed without times. */
    seen: number;
};

export type TAnalystOptions = {
    /** The Rise/Fall tick duration (N) to analyse and score with; read when a pass starts and an entry opens. */
    riseFallTicks?: () => number | null | undefined;
};

export class SequentialAnalyst {
    private state: TAnalystState;
    private listeners = new Set<() => void>();
    private timer: TTimer | null = null;
    private digits: number[] = [];
    private prices: number[] = [];
    private times: number[] = [];
    /** Entries still waiting for their result, oldest first. */
    private scoring: TScoring[] = [];

    constructor(
        symbol = '',
        private readonly families?: TSeqFamily[],
        private readonly step_ms = STEP_MS,
        private readonly options: TAnalystOptions = {}
    ) {
        this.state = initial(symbol);
    }

    /** The Rise/Fall tick duration (N) now. */
    riseFallTicks() {
        return cleanTicks(this.options.riseFallTicks?.());
    }

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };

    get = () => this.state;

    private set(patch: Partial<TAnalystState>) {
        this.state = { ...this.state, ...patch };
        this.listeners.forEach(fn => fn());
    }

    /** Starts over on another asset. */
    reset(symbol: string) {
        this.stopTimer();
        this.digits = [];
        this.prices = [];
        this.times = [];
        this.scoring = [];
        this.state = initial(symbol);
        this.listeners.forEach(fn => fn());
    }

    destroy() {
        this.stopTimer();
        this.listeners.clear();
    }

    private stopTimer() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }

    /** The newest sample for a candidate: the last digit, or the last one-tick move for Rise/Fall (pullback). */
    private lastSample(c: Pick<TSeqCandidate, 'contract'>) {
        if (!isMove(c)) return this.digits[this.digits.length - 1];
        const n = this.prices.length;
        return n > 1 ? Math.sign(this.prices[n - 1] - this.prices[n - 2]) : 0;
    }

    private evaluate() {
        return analyseMarket({
            digits: this.digits,
            prices: this.prices.length ? this.prices : undefined,
            families: this.families,
            rise_fall_ticks: this.state.rise_fall_ticks,
        });
    }

    /** An entry window opened on the newest tick: hold the entry until its result is in. */
    private openEntry(signal: TAnalystSignal) {
        const last = this.prices.length - 1;
        const move = isMove(signal);
        this.scoring.push({
            signal,
            entry_price: move && last >= 0 ? this.prices[last] : null,
            entry_time: move && this.times.length === this.prices.length ? this.times[last] : null,
            tick_count: move ? this.riseFallTicks() : 1,
            seen: 0,
        });
    }

    /**
     * The result of an entry once it is in, 'drop' when it can't be told (the entry tick left the buffer, or the
     * ticks after it have a gap or repeat), or null while it waits.
     */
    private settle(entry: TScoring): boolean | 'drop' | null {
        if (!isMove(entry.signal)) return winsSample(entry.signal, this.digits[this.digits.length - 1]);
        if (entry.entry_price === null) return 'drop';
        let exit: number | undefined;
        if (entry.entry_time !== null && this.times.length === this.prices.length) {
            // By time: a reloaded or trimmed buffer (reconnect) still finds T0 and counts N real ticks after it.
            const start = this.times.lastIndexOf(entry.entry_time);
            if (start < 0 || this.prices[start] !== entry.entry_price) return 'drop';
            if (start + entry.tick_count >= this.prices.length) return null;
            for (let i = start; i < start + entry.tick_count; i++) {
                if (!(this.times[i + 1] > this.times[i])) return 'drop';
            }
            exit = this.prices[start + entry.tick_count];
        } else {
            if (entry.seen < entry.tick_count) return null;
            exit = this.prices[this.prices.length - 1];
        }
        return riseFallOutcome(entry.signal.contract, entry.entry_price, exit) === 'won';
    }

    private scoreEntries() {
        if (!this.scoring.length) return;
        let { wins, losses } = this.state.record;
        this.scoring = this.scoring.filter(entry => {
            entry.seen++;
            const won = this.settle(entry);
            if (won === null) return true;
            if (won === true) wins++;
            else if (won === false) losses++;
            return false;
        });
        if (wins !== this.state.record.wins || losses !== this.state.record.losses)
            this.set({ record: { wins, losses } });
    }

    /**
     * One new tick: the asset's digits and prices so far, oldest first, and the ticks' times (epochs) when known,
     * which keep a Rise/Fall entry's N-tick count right across a reloaded buffer.
     */
    onTick(digits: number[], prices: number[] = [], times: number[] = []) {
        // The same tick again (a re-render, a resent stream message): nothing new to count.
        const last_time = times[times.length - 1];
        const is_repeat =
            last_time !== undefined &&
            this.times.length > 0 &&
            last_time === this.times[this.times.length - 1] &&
            digits.length === this.digits.length;
        this.digits = digits;
        this.prices = prices;
        this.times = times;
        if (is_repeat) return;
        const samples = digits.length;

        this.scoreEntries();

        const { phase } = this.state;
        if (samples < 1000) {
            this.set({ phase: 'warming', samples });
            return;
        }
        if (phase === 'warming') {
            this.set({ phase: 'analysing', samples });
            this.startPass();
            return;
        }
        if (phase === 'analysing') {
            this.set({ samples });
            // A pass still running finishes on the ticks it started with; the next one picks up the new ticks.
            if (!this.timer) this.startPass();
            return;
        }
        if (phase === 'pullback') this.watchPullback(samples);
        else if (phase === 'ready') this.countReady(samples);
    }

    /** Runs one full pass and reveals its steps one by one. */
    private startPass() {
        const rise_fall_ticks = this.riseFallTicks();
        if (rise_fall_ticks !== this.state.rise_fall_ticks) this.set({ rise_fall_ticks });
        const report = this.evaluate();
        this.set({ report, cycle: this.state.cycle + 1, step: 0 });
        const advance = () => {
            const step = this.state.step + 1;
            if (step < ANALYST_STEPS.length) {
                this.set({ step });
                this.timer = setTimeout(advance, this.step_ms);
                return;
            }
            this.timer = null;
            this.set({ step });
            this.validate(report);
        };
        this.timer = setTimeout(advance, this.step_ms);
    }

    /** Last stage: the same pick has to meet the Signal rule on VALIDATION_PASSES passes in a row. */
    private validate(report: TMarketReport) {
        const best = report.best;
        if (!best?.passes) {
            this.set({ validating: null });
            return;
        }
        const passes = this.state.validating?.label === best.label ? this.state.validating.passes + 1 : 1;
        if (passes < VALIDATION_PASSES) {
            this.set({ validating: { label: best.label, passes } });
            return;
        }
        const { contract, barrier, family, label, fair, confidence, z } = best;
        const signal = { contract, barrier, family, label, fair, confidence, z };
        // Matches/Differs have no pullback: the entry window opens at once.
        const no_pullback = !pullbackLength(signal);
        this.set({
            phase: no_pullback ? 'ready' : 'pullback',
            validating: null,
            signal,
            pullback: { ...PULLBACK_START, done: no_pullback, waited: 0 },
            ready_left: no_pullback ? READY_TICKS : 0,
            last_end: null,
        });
        if (no_pullback) this.openEntry(signal);
    }

    /** Waits for the signal's pullback (pullbackLength); drops it if the edge fades (stillHolds) or none comes. */
    private watchPullback(samples: number) {
        const signal = this.state.signal!;
        const report = this.evaluate();
        const now = report.ranked.find(r => r.label === signal.label);
        if (!now || !stillHolds(now)) {
            this.end('invalidated', samples, report);
            return;
        }
        const step = pullbackStep(signal, this.state.pullback, this.lastSample(signal));
        const waited = this.state.pullback.waited + 1;
        if (step.done) {
            this.set({
                phase: 'ready',
                samples,
                report,
                signal: { ...signal, confidence: now.confidence, z: now.z },
                pullback: { ...step, waited },
                ready_left: READY_TICKS,
            });
            this.openEntry(signal);
            return;
        }
        if (waited >= PULLBACK_TIMEOUT) {
            this.end('timeout', samples, report);
            return;
        }
        this.set({ samples, report, pullback: { ...step, waited } });
    }

    private countReady(samples: number) {
        const ready_left = this.state.ready_left - 1;
        if (ready_left <= 0) this.end('expired', samples, this.state.report);
        else this.set({ samples, ready_left });
    }

    private end(reason: TAnalystState['last_end'], samples: number, report: TMarketReport | null) {
        this.set({
            phase: 'analysing',
            samples,
            report,
            signal: null,
            last_end: reason,
            ready_left: 0,
            pullback: { ...PULLBACK_START, waited: 0 },
        });
        if (!this.timer) this.startPass();
    }
}

/** How many samples in a row against the signal its pullback needs (for progress text). */
export const pullbackTarget = (signal: Pick<TSeqCandidate, 'contract' | 'barrier'>) => pullbackLength(signal);
