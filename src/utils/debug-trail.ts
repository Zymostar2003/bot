// The trail: in debug mode (?debug=1), what the page's code was running when it got stuck.
//
// The black box (debug-console.ts) and its watcher tell *when* the page's code stopped, but not *what* it was
// running: a stuck page cannot write anything more. So, from the moment a socket closes, the browser reports
// offline or the network changes, and for a few seconds after that, every piece of work the page starts (event
// handlers, timers, animation frames, queued work such as React's) is written to the phone's storage *before* it
// runs, and marked done once it returns. Whatever is still not done after a freeze is what got stuck; the log page
// (/log.html) and the next load's log show it, with where it was set up (script position) and its first code.
//
// It has to be imported before everything else (first line of main.tsx), so that every handler and timer the app
// and its libraries set up goes through it. Only in debug mode: nothing changes for anyone else.

export const TRAIL_KEY = 'debug_trail';
/** How long after a socket closing, going offline or a network change every piece of work is written down. */
export const HOT_MS = 10000;
const KEEP = 40;
const CODE_CHARS = 90;

/** `n`: how many times in a row the same work ran (written down once). */
export type TTrailEntry = { at: number; what: string; from: string; code: string; ms?: number; n?: number };
export type TTrail = { saved_at: number; entries: TTrailEntry[] };

const isOn = (): boolean => {
    try {
        const param = new URLSearchParams(window.location.search).get('debug');
        if (param === '1') return true;
        if (param === '0') return false;
        return window.sessionStorage.getItem('debug_console') === '1';
    } catch {
        return false;
    }
};

let hot_until = 0;
const entries: TTrailEntry[] = [];

const isHot = () => Date.now() <= hot_until;

const save = () => {
    try {
        window.localStorage.setItem(TRAIL_KEY, JSON.stringify({ saved_at: Date.now(), entries } as TTrail));
    } catch {
        /* storage full or blocked */
    }
};

// Where a handler or timer was set up, as script positions below the call that set it up, without the page's
// address. Other debug tools' addEventListener wrappers are skipped, and so are React's own steps when the app
// code that started them is further down (for queued work that is the setState call, which is what matters).
const LIB_FRAME = /lib-react|react-dom/;
export const stackPlaces = (stack?: string): string => {
    if (!stack) return '';
    const lines = stack
        .split('\n')
        .slice(2)
        .filter(line => /^\s*at /.test(line) && !/\.addEventListener \(/.test(line))
        .map(line =>
            line
                .trim()
                .replace(/^at /, '')
                .replace(/https?:\/\/[^/]+\//g, '')
        );
    const app = lines.filter(line => !LIB_FRAME.test(line));
    if (!app.length || app[0] === lines[0]) return lines.slice(0, 3).join(' < ');
    return `${lines[0]} < … < ${app.slice(0, 6).join(' < ')}`;
};

const frames = (error?: Error): string => stackPlaces(error?.stack);

// A deeper stack than the browser's default 10 steps, so the app code under React's own steps is still in it.
// Its own step is taken out, so the stack reads as if made where it was called (like `new Error()` there): the
// stand-in that calls it is then dropped with the first step, and the code that set up the work comes first.
export const deepError = (): Error => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 41;
    const error = new Error();
    Error.stackTraceLimit = limit;
    if (typeof error.stack === 'string') {
        const lines = error.stack.split('\n');
        if (/^\s*at /.test(lines[1] ?? '')) lines.splice(1, 1);
        error.stack = lines.join('\n');
    }
    return error;
};

const codeOf = (fn: unknown): string => {
    try {
        return String(fn).replace(/\s+/g, ' ').slice(0, CODE_CHARS);
    } catch {
        return '';
    }
};

const targetName = (target: unknown): string => {
    try {
        if (typeof WebSocket !== 'undefined' && target instanceof WebSocket)
            return `socket ${new URL(target.url).host}`;
        if (target === window) return 'window';
        if (target === document) return 'document';
        if (typeof MessagePort !== 'undefined' && target instanceof MessagePort) return 'message port';
        if (typeof Element !== 'undefined' && target instanceof Element) return target.tagName.toLowerCase();
        return Object.prototype.toString.call(target).slice(8, -1);
    } catch {
        return '?';
    }
};

// Always written down (they are rare), and they start the few seconds in which everything is.
const isTrigger = (type: string | undefined, target: unknown): boolean => {
    if (!type) return false;
    if (type === 'close' || type === 'error') return typeof WebSocket !== 'undefined' && target instanceof WebSocket;
    if (type === 'offline' || type === 'online') return target === window;
    return type === 'change' && targetName(target) === 'NetworkInformation';
};

/** Runs `fn`, writing it down first (and marking it done after) when it is a trigger or the page is hot. */
export const runTraced = <T>(
    describe: () => string,
    fn: (...args: any[]) => T, // eslint-disable-line @typescript-eslint/no-explicit-any
    self: unknown,
    args: ArrayLike<unknown>,
    from: Error | undefined,
    trigger = false
): T => {
    if (trigger) hot_until = Date.now() + HOT_MS;
    else if (!isHot()) return fn.apply(self, args as unknown[]);
    const entry: TTrailEntry = { at: Date.now(), what: describe(), from: frames(from), code: codeOf(fn) };
    const last = entries[entries.length - 1];
    if (
        last &&
        last.ms !== undefined &&
        last.what === entry.what &&
        last.from === entry.from &&
        last.code === entry.code
    ) {
        // The same work again (e.g. a timer that runs every frame): one line with a count, so the rest stays.
        entries.pop();
        entry.n = (last.n ?? 1) + 1;
    }
    entries.push(entry);
    if (entries.length > KEEP) entries.shift();
    save();
    const started = performance.now();
    try {
        return fn.apply(self, args as unknown[]);
    } finally {
        entry.ms = Math.round(performance.now() - started);
        save();
    }
};

type TListener = EventListenerOrEventListenerObject;

const traceListeners = () => {
    // One stand-in per listener, so removeEventListener finds it again.
    const stand_ins = new WeakMap<object, EventListener>();
    const standIn = (listener: TListener, from: Error): EventListener => {
        let stand_in = stand_ins.get(listener);
        if (stand_in) return stand_in;
        stand_in = function (this: unknown, event: Event) {
            const is_fn = typeof listener === 'function';
            const fn = is_fn ? listener : (listener as EventListenerObject).handleEvent;
            if (typeof fn !== 'function') return undefined;
            const target = event?.currentTarget;
            return runTraced(
                () => `${event?.type} on ${targetName(target)}${fn.name ? ` (${fn.name})` : ''}`,
                fn,
                is_fn ? this : listener,
                // eslint-disable-next-line prefer-rest-params
                arguments,
                from,
                isTrigger(event?.type, target)
            );
        };
        stand_ins.set(listener, stand_in);
        return stand_in;
    };

    // Browsers keep window's addEventListener on EventTarget.prototype; some environments give window its own.
    const holders: object[] = [EventTarget.prototype];
    if (Object.prototype.hasOwnProperty.call(window, 'addEventListener')) holders.push(window);
    holders.forEach(holder => {
        const h = holder as EventTarget;
        const add = h.addEventListener;
        const remove = h.removeEventListener;
        h.addEventListener = function (this: EventTarget, type: string, listener: TListener | null, options?: any) {
            if (!listener || (typeof listener !== 'function' && typeof listener !== 'object'))
                return add.call(this, type, listener, options);
            return add.call(this, type, standIn(listener, new Error()), options);
        };
        h.removeEventListener = function (this: EventTarget, type: string, listener: TListener | null, options?: any) {
            const stand_in = listener ? stand_ins.get(listener) : undefined;
            if (stand_in) remove.call(this, type, stand_in, options);
            return remove.call(this, type, listener, options);
        };
    });
};

// socket.onclose = …, port.onmessage = … (React's scheduler runs its work through a message port).
const traceHandlerProperty = (proto: object | undefined, prop: string) => {
    const desc = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (!proto || !desc?.get || !desc.set) return;
    const { get, set } = desc;
    const handlers = new WeakMap<object, unknown>();
    Object.defineProperty(proto, prop, {
        ...desc,
        get(this: object) {
            return handlers.has(this) ? handlers.get(this) : get.call(this);
        },
        set(this: object, fn: unknown) {
            handlers.set(this, fn);
            if (typeof fn !== 'function') {
                set.call(this, fn);
                return;
            }
            const from = new Error();
            set.call(this, function (this: unknown, event: Event) {
                return runTraced(
                    () => `${event?.type} on ${targetName(this)} (${prop})`,
                    fn as (event: Event) => unknown,
                    this,
                    // eslint-disable-next-line prefer-rest-params
                    arguments,
                    from,
                    isTrigger(event?.type, this)
                );
            });
        },
    });
};

const traceTimers = () => {
    const w = window as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const native_timeout = w.setTimeout;
    const native_interval = w.setInterval;
    const native_frame = w.requestAnimationFrame;
    const native_microtask = w.queueMicrotask;

    // Where a timer was set up is only looked up while hot: timers are set up all the time.
    w.setTimeout = function (handler: unknown, ms?: number, ...rest: unknown[]) {
        if (typeof handler !== 'function') return native_timeout.call(window, handler, ms, ...rest);
        const from = isHot() ? deepError() : undefined;
        return native_timeout.call(
            window,
            function (this: unknown) {
                // eslint-disable-next-line prefer-rest-params
                return runTraced(() => `timer (${ms ?? 0} ms)`, handler as () => unknown, this, arguments, from);
            },
            ms,
            ...rest
        );
    };
    w.setInterval = function (handler: unknown, ms?: number, ...rest: unknown[]) {
        if (typeof handler !== 'function') return native_interval.call(window, handler, ms, ...rest);
        const from = new Error();
        return native_interval.call(
            window,
            function (this: unknown) {
                const args = arguments; // eslint-disable-line prefer-rest-params
                return runTraced(() => `repeating timer (${ms ?? 0} ms)`, handler as () => unknown, this, args, from);
            },
            ms,
            ...rest
        );
    };
    if (typeof native_frame === 'function')
        w.requestAnimationFrame = function (callback: FrameRequestCallback) {
            const from = isHot() ? deepError() : undefined;
            return native_frame.call(window, (time: number) =>
                runTraced(() => 'animation frame', callback, undefined, [time], from)
            );
        };
    if (typeof native_microtask === 'function')
        w.queueMicrotask = function (callback: () => void) {
            if (!isHot()) return native_microtask.call(window, callback);
            const from = deepError();
            return native_microtask.call(window, () => runTraced(() => 'queued work', callback, undefined, [], from));
        };
};

/** The trail saved on this phone, if any. */
export const readTrail = (): TTrail | null => {
    try {
        const trail = JSON.parse(window.localStorage.getItem(TRAIL_KEY) || 'null');
        return trail && Array.isArray(trail.entries) ? (trail as TTrail) : null;
    } catch {
        return null;
    }
};

const clockMs = (ms: number) => `${new Date(ms).toTimeString().slice(0, 8)}.${String(ms % 1000).padStart(3, '0')}`;

/** One trail entry in words; work that never returned is marked NOT FINISHED. */
export const describeEntry = (entry: TTrailEntry): string =>
    `${clockMs(entry.at)} ${entry.what}${entry.n ? ` (×${entry.n})` : ''}: ${
        entry.ms === undefined ? 'NOT FINISHED' : `${entry.ms} ms`
    }` + `${entry.from ? ` | set up at ${entry.from}` : ''}${entry.code ? ` | code: ${entry.code}` : ''}`;

let installed = false;

export const startTrail = () => {
    if (installed || typeof window === 'undefined' || !isOn()) return;
    installed = true;
    try {
        traceListeners();
        traceHandlerProperty(typeof WebSocket !== 'undefined' ? WebSocket.prototype : undefined, 'onclose');
        traceHandlerProperty(typeof WebSocket !== 'undefined' ? WebSocket.prototype : undefined, 'onerror');
        traceHandlerProperty(typeof MessagePort !== 'undefined' ? MessagePort.prototype : undefined, 'onmessage');
        traceTimers();
    } catch {
        /* this browser does not allow it: the rest of the debug log still works */
    }
};

startTrail();
