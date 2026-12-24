/**
 * Everything in a worker that could reach the network, storage, other pages or other workers. The past-ticks test
 * removes all of it before a bot's code runs (replay.worker.ts), so a test can never send or keep anything: its only
 * way out is the result it hands back to the page.
 */
export const BLOCKED_GLOBALS = [
    'fetch',
    'fetchLater',
    'XMLHttpRequest',
    'WebSocket',
    'WebSocketStream',
    'WebTransport',
    'EventSource',
    'importScripts',
    'indexedDB',
    'caches',
    'cookieStore',
    'navigator',
    'Worker',
    'SharedWorker',
    'BroadcastChannel',
    'FontFace',
    'fonts',
    'Notification',
    'postMessage',
];

type TScope = Record<string, unknown>;

/**
 * Removes BLOCKED_GLOBALS from `scope` and the prototypes it inherits them from. Throws, so nothing runs, if any is
 * still reachable afterwards.
 */
export const lockDown = (scope: object) => {
    for (
        let target: object | null = scope;
        target && target !== Object.prototype;
        target = Object.getPrototypeOf(target)
    ) {
        BLOCKED_GLOBALS.forEach(name => {
            const descriptor = Object.getOwnPropertyDescriptor(target, name);
            if (!descriptor) return;
            if (descriptor.configurable) delete (target as TScope)[name];
            else if (descriptor.writable) (target as TScope)[name] = undefined;
        });
    }
    const left = BLOCKED_GLOBALS.filter(name => (scope as TScope)[name] !== undefined);
    if (left.length) throw new Error(`Could not close ${left.join(', ')} for the test.`);
};

/** Code that loads other code (import(…)) can't be stopped by removing globals, so such a bot isn't replayed. */
export const loadsOtherCode = (code: string) => /\bimport\s*\(/.test(code) || /\bimport\s*\.\s*meta\b/.test(code);
