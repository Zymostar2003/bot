import { fetchPastTicks, fetchPrices, TPastTicks, TSend } from './deriv-data';
import { loadsOtherCode } from './lockdown';
import { TPrice, TReplayInput, TReplayResult, TWorkerResult } from './replay';

/** A replay that takes longer than this has the bot stuck (a loop that never waits for a tick): it is stopped. */
export const REPLAY_TIMEOUT_MS = 120000;
/** Each pass can find new stakes to price (a martingale's next stake); a bot still finding new ones stops here. */
export const MAX_PRICE_PASSES = 12;

export type TTestProgress =
    | { step: 'ticks'; ticks: number; hours: number }
    | { step: 'replay'; pass: number }
    | { step: 'prices'; count: number };

export type TTestOutcome =
    | {
          status: 'done';
          result: Extract<TReplayResult, { status: 'done' }>;
          ticks: { count: number; first: number; last: number };
          /** Deriv's prices the replay used, by priceKey. */
          prices: Record<string, TPrice>;
      }
    | { status: 'unsupported'; feature: string }
    | { status: 'failed'; message: string }
    | { status: 'cancelled' };

/** One replay in a fresh, locked-down worker (replay.worker.ts), stopped if it runs too long or is cancelled. */
export const replayInWorker = (
    input: TReplayInput,
    { timeout_ms = REPLAY_TIMEOUT_MS, signal }: { timeout_ms?: number; signal?: AbortSignal } = {}
): Promise<TWorkerResult | { status: 'cancelled' }> =>
    // The worker's factory is loaded on first use: the page (and its tests) never need it until a test starts.
    new Promise(resolve => {
        const watch = (worker: Worker) => {
            let finished = false;
            const finish = (result: TWorkerResult | { status: 'cancelled' }) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                signal?.removeEventListener('abort', cancel);
                worker.terminate();
                resolve(result);
            };
            const cancel = () => finish({ status: 'cancelled' });
            const timer = setTimeout(
                () =>
                    finish({
                        status: 'failed',
                        message: 'The bot got stuck: it kept running without waiting for a tick.',
                    }),
                timeout_ms
            );
            if (signal?.aborted) {
                cancel();
                return;
            }
            signal?.addEventListener('abort', cancel);
            worker.onmessage = (event: MessageEvent<TWorkerResult>) => finish(event.data);
            worker.onerror = (event: ErrorEvent) => {
                event.preventDefault?.();
                finish({ status: 'failed', message: event.message || 'The test stopped unexpectedly.' });
            };
            try {
                worker.postMessage(input);
            } catch (e) {
                finish({ status: 'failed', message: `The test could not start: ${(e as Error)?.message ?? e}` });
            }
        };
        import('./create-worker')
            .then(({ createReplayWorker }) => watch(createReplayWorker()))
            .catch(e =>
                resolve({ status: 'failed', message: `The test could not start: ${(e as Error)?.message ?? e}` })
            );
    });

export type TTestInput = {
    code: string;
    symbol: string;
    currency: string;
    decimals: number;
    balance: number;
    send: TSend;
    hours?: number;
    seed?: number;
    signal?: AbortSignal;
    onProgress?: (progress: TTestProgress) => void;
    /** For tests: ticks already read. */
    ticks?: TPastTicks;
};

/**
 * The past-ticks test: reads the market's last `hours` of ticks from Deriv, replays the bot on them, and asks Deriv
 * the price of every contract the bot buys (each stake, barrier and type), replaying again until every trade was
 * priced by Deriv. Nothing is bought.
 */
export const runPastTicksTest = async ({
    code,
    symbol,
    currency,
    decimals,
    balance,
    send,
    hours = 24,
    seed = Date.now() % 2147483647,
    signal,
    onProgress,
    ticks: known_ticks,
}: TTestInput): Promise<TTestOutcome> => {
    if (loadsOtherCode(code)) return { status: 'unsupported', feature: 'code that loads other code' };
    let ticks = known_ticks;
    if (!ticks) {
        try {
            ticks = await fetchPastTicks(send, symbol, {
                hours,
                onProgress: progress => onProgress?.({ step: 'ticks', ...progress }),
            });
        } catch (e) {
            return {
                status: 'failed',
                message: `Could not read ${symbol}'s past ticks from Deriv: ${(e as Error).message}`,
            };
        }
    }
    if (signal?.aborted) return { status: 'cancelled' };
    const prices: Record<string, TPrice> = {};
    for (let pass = 1; pass <= MAX_PRICE_PASSES; pass++) {
        onProgress?.({ step: 'replay', pass });
        const result = await replayInWorker(
            {
                code,
                symbol,
                pip: ticks.pip,
                currency,
                decimals,
                balance,
                epochs: ticks.epochs,
                quotes: ticks.quotes,
                prices,
                seed,
            },
            { signal }
        );
        if (result.status !== 'done') return result;
        if (!result.missing.length) {
            return {
                status: 'done',
                result,
                ticks: {
                    count: ticks.epochs.length,
                    first: ticks.epochs[0],
                    last: ticks.epochs[ticks.epochs.length - 1],
                },
                prices,
            };
        }
        onProgress?.({ step: 'prices', count: result.missing.length });
        try {
            await fetchPrices(send, result.missing, prices);
        } catch (e) {
            return { status: 'failed', message: (e as Error).message };
        }
        if (signal?.aborted) return { status: 'cancelled' };
    }
    return {
        status: 'failed',
        message: `The bot kept buying contracts at new stakes after ${MAX_PRICE_PASSES} rounds of prices, so the test stopped.`,
    };
};
