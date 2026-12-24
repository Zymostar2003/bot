import { lockDown } from './lockdown';
import { replayBot, TReplayInput, TWorkerResult } from './replay';

// Runs one replay of a bot's code, sent by run-replay.ts, in a worker of its own. Before any bot code runs, the
// worker loses every way to reach the network or storage (lockdown.ts); the result is its only message back.
const scope = self as unknown as {
    postMessage: (message: TWorkerResult) => void;
    onmessage: ((event: MessageEvent<TReplayInput>) => void) | null;
};
const reply = scope.postMessage.bind(scope);
let closed = '';
try {
    lockDown(self);
} catch (e) {
    closed = (e as Error)?.message || 'The test could not start.';
}

scope.onmessage = event => {
    if (closed) {
        reply({ status: 'failed', message: closed });
        return;
    }
    let result: TWorkerResult;
    try {
        result = replayBot(event.data);
    } catch (e) {
        result = { status: 'failed', message: String((e as Error)?.message ?? e) };
    }
    reply(result);
};
