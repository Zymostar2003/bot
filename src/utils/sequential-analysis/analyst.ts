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

import { analyseMarket, stillHolds, TMarketReport } from '@/utils/digit-framework/market-report';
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
    /** Did the first tick after each entry window opened go the signal's way. */
    record: { wins: number; losses: number };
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
});

const isMove = (c: Pick<TSeqCandidate, 'contract'>) => c.contract === 'CALL' || c.contract === 'PUT';

export class SequentialAnalyst {
    private state: TAnalystState;
    private listeners = new Set<() => void>();
    private timer: TTimer | null = null;
    private digits: number[] = [];
    private prices: number[] = [];
    /** The entry that still needs its first tick scored. */
    private scoring: TAnalystSignal | null = null;

    constructor(
        symbol = '',
        private readonly families?: TSeqFamily[],
        private readonly step_ms = STEP_MS
    ) {
        this.state = initial(symbol);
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
        this.scoring = null;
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

    /** The newest sample for a candidate: the last digit, or the last move for Rise/Fall. */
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
        });
    }

    /** One new tick: the asset's digits and prices so far, oldest first. */
    onTick(digits: number[], prices: number[] = []) {
        this.digits = digits;
        this.prices = prices;
        const samples = digits.length;

        if (this.scoring) {
            const won = winsSample(this.scoring, this.lastSample(this.scoring));
            const { wins, losses } = this.state.record;
            this.set({ record: won ? { wins: wins + 1, losses } : { wins, losses: losses + 1 } });
            this.scoring = null;
        }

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
        if (no_pullback) this.scoring = signal;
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
            this.scoring = signal;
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
