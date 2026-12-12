import * as constants from './state/constants';

// `watch('before')` / `watch('during')` gate the bot's Before/During Purchase loops:
//   while (watch('before')) { beforePurchase(); }
//   while (watch('during')) { duringPurchase(); }
//
// Speed rules (each trade used to lose up to two ticks of idle time here):
// - Leaving a scope (purchase made, contract sold) resolves at once, never waiting for a tick.
// - The first pass after entering a scope (each run's Before Purchase, a contract's first During Purchase)
//   runs as soon as the scope is ready, on the latest tick.
// - Later passes in the same scope still wait for a new tick, so a Before Purchase that doesn't buy is
//   re-checked once per tick instead of spinning.

/* The watchScope function is called randomly and resets the prevTick
 * which leads to the same problem we try to solve. So prevTick is isolated
 */
let prevTick;
// Per store (one per bot run session): the scope entry each scope last passed in.
const passed_entries = new WeakMap();

const getPassed = store => {
    if (!passed_entries.has(store)) passed_entries.set(store, {});
    return passed_entries.get(store);
};

export const watchScope = ({ store, stopScope, passScope, passFlag }) => {
    const passed = getPassed(store);
    const isReady = state => state.scope === passScope && Boolean(state[passFlag]);
    const isFirstPass = state => isReady(state) && passed[passScope] !== state.entry;
    const markPassed = state => {
        passed[passScope] = state.entry;
        prevTick = state.newTick;
    };

    const initial = store.getState();
    // in case watch is called after stop is fired
    if (initial.scope === stopScope) {
        return Promise.resolve(false);
    }
    if (isFirstPass(initial)) {
        markPassed(initial);
        return Promise.resolve(true);
    }

    return new Promise(resolve => {
        const unsubscribe = store.subscribe(() => {
            const newState = store.getState();

            if (newState.scope === stopScope) {
                unsubscribe();
                resolve(false);
                return;
            }

            if (isFirstPass(newState)) {
                unsubscribe();
                markPassed(newState);
                resolve(true);
                return;
            }

            if (newState.newTick === prevTick) return;
            prevTick = newState.newTick;

            if (isReady(newState)) {
                unsubscribe();
                markPassed(newState);
                resolve(true);
            }
        });
    });
};

export const watchBefore = store =>
    watchScope({
        store,
        stopScope: constants.DURING_PURCHASE,
        passScope: constants.BEFORE_PURCHASE,
        passFlag: 'proposalsReady',
    });

export const watchDuring = store =>
    watchScope({
        store,
        stopScope: constants.STOP,
        passScope: constants.DURING_PURCHASE,
        passFlag: 'openContract',
    });
