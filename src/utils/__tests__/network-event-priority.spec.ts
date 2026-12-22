import type * as Priority from '../network-event-priority';

const original = Object.getOwnPropertyDescriptor(window, 'event');

const load = (): typeof Priority => {
    let mod: typeof Priority | undefined;
    jest.isolateModules(() => {
        mod = require('../network-event-priority'); // eslint-disable-line @typescript-eslint/no-var-requires
    });
    return mod as typeof Priority;
};

// What React sees as the event in progress, from inside a handler.
const eventSeenDuring = (target: EventTarget, type: string): Event | undefined => {
    let seen: Event | undefined;
    const listener = () => {
        seen = window.event;
    };
    target.addEventListener(type, listener);
    target.dispatchEvent(new Event(type));
    target.removeEventListener(type, listener);
    return seen;
};

describe('network event priority (freeze fix)', () => {
    afterEach(() => {
        if (original) Object.defineProperty(window, 'event', original);
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('hides the network events from the urgency check, and nothing else', () => {
        if (!original?.get) return; // this test browser has no window.event to hide
        expect(load().installNetworkEventPriority()).toBe(false); // installed already on import
        expect(eventSeenDuring(window, 'offline')).toBeUndefined();
        expect(eventSeenDuring(window, 'online')).toBeUndefined();
        const button = document.createElement('button');
        document.body.appendChild(button);
        expect(eventSeenDuring(button, 'click')?.type).toBe('click');
        expect(eventSeenDuring(window, 'resize')?.type).toBe('resize');
        button.remove();
    });

    it('knows the network events', () => {
        const { isNetworkEvent } = load();
        const on = (target: EventTarget, type: string) => {
            const event = new Event(type);
            Object.defineProperty(event, 'target', { value: target });
            return event;
        };
        expect(isNetworkEvent(on(window, 'offline'))).toBe(true);
        expect(isNetworkEvent(on(window, 'resize'))).toBe(false);
        expect(isNetworkEvent(on(document.createElement('input'), 'change'))).toBe(false);
        expect(isNetworkEvent(undefined)).toBe(false);
    });

    it('stays off during the debug test without the fix', () => {
        window.history.replaceState(null, '', '/?debug=1&fix=off');
        const before = Object.getOwnPropertyDescriptor(window, 'event');
        load();
        expect(Object.getOwnPropertyDescriptor(window, 'event')).toEqual(before);
    });
});
