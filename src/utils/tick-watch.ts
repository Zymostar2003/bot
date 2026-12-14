// Notices a tick stream that went quiet while its socket stays open (Wi-Fi off and on can leave a socket that
// answers pings but has lost its subscription). Only a stream that was ticking steadily counts: a closed market or
// one that ticks slowly is never called stalled.

export const STALL_MS = 15000;
/** Ticks before the stall that must have come at least this often (on average). */
export const STEADY_GAP_MS = 3000;
export const STEADY_TICKS = 5;

export type TTickWatch = {
    /** Record a live tick. */
    tick: (now?: number) => void;
    /** Forget the ticks so far (new symbol, new subscription). */
    reset: () => void;
    /** Whether a steady stream has been silent for STALL_MS. */
    isStalled: (now?: number) => boolean;
};

export const createTickWatch = (): TTickWatch => {
    let times: number[] = [];
    return {
        tick: (now = Date.now()) => {
            times.push(now);
            if (times.length > STEADY_TICKS + 1) times = times.slice(-(STEADY_TICKS + 1));
        },
        reset: () => {
            times = [];
        },
        isStalled: (now = Date.now()) => {
            if (times.length < STEADY_TICKS + 1) return false;
            const last = times[times.length - 1];
            const steady = (last - times[0]) / STEADY_TICKS <= STEADY_GAP_MS;
            return steady && now - last > STALL_MS;
        },
    };
};
