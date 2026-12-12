import * as constants from '../constants';

const initialState = {
    scope: constants.STOP,
    proposalsReady: false,
};

// eslint-disable-next-line default-param-last
const signal = (state = initialState, action) => {
    switch (action.type) {
        // `entry` counts scope entries (each run, each purchase) so watch-scope.js can run the first
        // pass of a scope at once and only wait for new ticks after that.
        case constants.START:
            return {
                scope: constants.BEFORE_PURCHASE,
                proposalsReady: state.proposalsReady,
                newTick: state.newTick,
                entry: (state.entry || 0) + 1,
            };
        case constants.PROPOSALS_READY:
            return {
                ...state,
                proposalsReady: true,
            };
        case constants.CLEAR_PROPOSALS:
            return {
                ...state,
                proposalsReady: false,
            };
        case constants.PURCHASE_SUCCESSFUL:
            return {
                scope: constants.DURING_PURCHASE,
                openContract: false,
                proposalsReady: state.proposalsReady,
                newTick: state.newTick,
                entry: (state.entry || 0) + 1,
            };
        case constants.OPEN_CONTRACT:
            return {
                scope: constants.DURING_PURCHASE,
                openContract: true,
                proposalsReady: state.proposalsReady,
                newTick: state.newTick,
                entry: state.entry,
            };
        case constants.SELL:
            return {
                scope: constants.STOP,
                proposalsReady: state.proposalsReady,
                newTick: state.newTick,
                entry: state.entry,
            };
        case constants.NEW_TICK:
            return {
                ...state,
                newTick: action.payload,
            };
        default:
            return state;
    }
};

export default signal;
