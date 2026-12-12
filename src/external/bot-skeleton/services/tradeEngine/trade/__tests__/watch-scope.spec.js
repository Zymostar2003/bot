import { applyMiddleware, createStore } from 'redux';
import { thunk } from 'redux-thunk';
import { openContractReceived, proposalsReady, purchaseSuccessful, sell, start } from '../state/actions';
import * as constants from '../state/constants';
import rootReducer from '../state/reducers';
import { watchBefore, watchDuring } from '../watch-scope';

const tick = (store, epoch) => store.dispatch({ type: constants.NEW_TICK, payload: epoch });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

// Resolves to 'pending' if the watch hasn't resolved yet.
const peek = async promise => {
    let value = 'pending';
    promise.then(v => (value = v));
    await settle();
    return value;
};

describe('watch-scope', () => {
    let store;
    beforeEach(() => {
        store = createStore(rootReducer, applyMiddleware(thunk));
        tick(store, 100);
    });

    it('runs Before Purchase at once on start, then once per new tick', async () => {
        store.dispatch(start());
        store.dispatch(proposalsReady());
        expect(await peek(watchBefore(store))).toBe(true);

        // Before Purchase didn't buy: the next pass waits for a new tick instead of spinning.
        const second = watchBefore(store);
        expect(await peek(second)).toBe('pending');
        tick(store, 101);
        expect(await peek(second)).toBe(true);
    });

    it('passes as soon as proposals become ready, without waiting for a tick', async () => {
        store.dispatch(start());
        const waiting = watchBefore(store);
        expect(await peek(waiting)).toBe('pending');
        store.dispatch(proposalsReady());
        expect(await peek(waiting)).toBe(true);
    });

    it('leaves Before Purchase as soon as the purchase is made', async () => {
        store.dispatch(start());
        store.dispatch(proposalsReady());
        await watchBefore(store);
        store.dispatch(purchaseSuccessful());
        expect(await peek(watchBefore(store))).toBe(false);
    });

    it('runs During Purchase on the first contract update and finishes as soon as it is sold', async () => {
        store.dispatch(start());
        store.dispatch(proposalsReady());
        await watchBefore(store);
        store.dispatch(purchaseSuccessful());

        const first = watchDuring(store);
        expect(await peek(first)).toBe('pending');
        store.dispatch(openContractReceived());
        expect(await peek(first)).toBe(true);

        const second = watchDuring(store);
        store.dispatch(openContractReceived()); // same tick: wait
        expect(await peek(second)).toBe('pending');
        store.dispatch(sell()); // sold: no waiting for the next tick
        expect(await peek(second)).toBe(false);
    });

    it('starts the next run at once after trade again', async () => {
        for (let run = 0; run < 3; run++) {
            store.dispatch(start());
            store.dispatch(proposalsReady());
            expect(await peek(watchBefore(store))).toBe(true);
            store.dispatch(purchaseSuccessful());
            store.dispatch(openContractReceived());
            expect(await peek(watchDuring(store))).toBe(true);
            store.dispatch(sell());
            expect(await peek(watchDuring(store))).toBe(false);
        }
    });
});
