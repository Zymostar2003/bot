// AI mode: a gate in front of the trade engine's purchases (Purchase.js). Armed from the Agent or the Scanner
// with the signal the bot was set to, it holds the first purchase until the pullback is in: pullbackLength ticks
// in a row against the signal (2 for Over 0/1/2 and Under 9/8/7, 3 for the rest; digits that lose it, the
// barrier digit included; for Rise, down moves; for Fall, up moves). Then it lets RUNS purchases through,
// waits for the next pullback, and so on until the bot stops. Unarmed, it lets everything through.

import { TBotContract } from '@/utils/agent/even-odd-bot';
import { pullbackLength, winsSample } from '@/utils/sequential-analysis/engine';

export const AI_MODE_RUNS = 4;
/** Ticks in a row against the plan that make its pullback. */
export const aiModePullback = (plan: Pick<TAiModePlan, 'contract' | 'barrier'>) => pullbackLength(plan);

/** Matches and Differs bet on one digit, with nothing to pull back against, so AI mode is not offered for them. */
export const isAiModeContract = (contract?: string | null) =>
    !!contract && contract !== 'DIGITMATCH' && contract !== 'DIGITDIFF';

export type TAiModePlan = {
    symbol: string;
    contract: TBotContract;
    barrier: number | null;
    /** "EVEN", "OVER 3", "RISE"… for the journal. */
    label: string;
};

export type TAiModeTick = { epoch: number; quote: number };

export type TAiModeState = {
    plan: TAiModePlan | null;
    /** Purchases in the current batch. */
    bought: number;
    /** Waiting for the pullback before the next batch. */
    waiting: boolean;
    /** Ticks in a row against the signal while waiting. */
    against: number;
    /** Batches completed. */
    batches: number;
};

type TNotify = (className: string, message: string) => void;

const isMove = (contract: TBotContract) => contract === 'CALL' || contract === 'PUT';
const lastDigit = (quote: number, pip: number) => Number(Number(quote).toFixed(pip).slice(-1));

// Armed, it starts out waiting for the first pullback.
const idle = (plan: TAiModePlan | null = null): TAiModeState => ({
    plan,
    bought: 0,
    waiting: !!plan,
    against: 0,
    batches: 0,
});

export class AiMode {
    private state: TAiModeState = idle();
    private listeners = new Set<() => void>();
    /** Last tick counted while waiting, so each tick counts once however often the engine asks. */
    private seen_epoch = 0;
    notify: TNotify = () => undefined;

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };

    get = () => this.state;

    private set(patch: Partial<TAiModeState>) {
        this.state = { ...this.state, ...patch };
        this.listeners.forEach(fn => fn());
    }

    get is_armed() {
        return !!this.state.plan;
    }

    arm(plan: TAiModePlan) {
        this.seen_epoch = 0;
        this.state = idle(plan);
        this.listeners.forEach(fn => fn());
    }

    /** Stands down. Given a plan, only if that plan is still the armed one (a later arm is left alone). */
    disarm(plan?: TAiModePlan) {
        if (!this.state.plan || (plan && this.state.plan !== plan)) return;
        this.seen_epoch = 0;
        this.state = idle();
        this.listeners.forEach(fn => fn());
    }

    /** Whether a tick goes against the signal. Flat ticks count for neither side of Rise/Fall. */
    private isAgainst(prev: TAiModeTick | undefined, tick: TAiModeTick, pip: number) {
        const plan = this.state.plan!;
        if (isMove(plan.contract)) {
            if (!prev) return null;
            const move = Math.sign(tick.quote - prev.quote);
            if (!move) return null;
            return !winsSample(plan, move);
        }
        return !winsSample(plan, lastDigit(tick.quote, pip));
    }

    /**
     * Asked by the trade engine before each purchase, with the asset's ticks (oldest first). Returns whether
     * to buy now; when it says no, the engine asks again on the next tick.
     */
    allowPurchase(symbol: string, ticks: TAiModeTick[], pip: number): boolean {
        const { plan } = this.state;
        if (!plan || plan.symbol !== symbol) return true;
        if (!this.state.waiting) return true;
        const pullback = aiModePullback(plan);
        if (!pullback) {
            this.set({ waiting: false, against: 0, bought: 0 });
            return true;
        }

        const last = ticks[ticks.length - 1];
        if (!last) return false;
        // The wait starts at the tick the run (or the batch) started on.
        if (!this.seen_epoch) {
            this.seen_epoch = last.epoch;
            if (!this.state.batches)
                this.notify(
                    'info',
                    `AI mode: waiting for ${pullback} ticks in a row against ${plan.label} before the first ${AI_MODE_RUNS} runs.`
                );
            return false;
        }
        let { against } = this.state;
        ticks.forEach((tick, i) => {
            if (tick.epoch <= this.seen_epoch) return;
            const is_against = this.isAgainst(ticks[i - 1], tick, pip);
            if (is_against === true) against++;
            else if (is_against === false) against = 0;
        });
        this.seen_epoch = last.epoch;
        if (against >= pullback) {
            this.notify(
                'success',
                `AI mode: pullback of ${pullback} ticks against ${plan.label} is in. Buying ${AI_MODE_RUNS} runs.`
            );
            this.set({ waiting: false, against: 0, bought: 0 });
            return true;
        }
        if (against !== this.state.against) this.set({ against });
        return false;
    }

    /** A purchase went through. */
    onPurchased() {
        const { plan } = this.state;
        if (!plan) return;
        const bought = this.state.bought + 1;
        if (bought < AI_MODE_RUNS) {
            this.set({ bought });
            return;
        }
        this.seen_epoch = 0;
        this.set({ bought, waiting: true, against: 0, batches: this.state.batches + 1 });
        this.notify(
            'info',
            `AI mode: ${AI_MODE_RUNS} runs done. Waiting for ${aiModePullback(plan)} ticks in a row against ${plan.label} before buying again.`
        );
    }
}

export const aiMode = new AiMode();
