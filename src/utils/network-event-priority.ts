// Keeps a dropped connection from freezing the page (Chrome on Android, Wi-Fi off).
//
// React decides how urgent a state update is from the browser event in progress (`window.event`): an update made
// while a tap or a key press is being handled is rendered at once, in queued work (microtasks) that runs before the
// page does anything else. Two browser events that are not taps share names with ones React treats as taps: a
// socket's 'close' and the phone's network 'change'. And Chrome keeps `window.event` set while the queued work after
// an event's handlers runs. So when the Wi-Fi dropped, every update made in the work that followed the network
// change was "urgent", and so was every update that one caused. A component that sets state again after each
// render then never let go: the page's code ran in queued work for ever, so nothing else (taps, timers, drawing)
// ever ran again. The debug log showed exactly that: React's queued work running 6,155 times in 10 seconds, right
// after the network change, while everything else stopped.
//
// The network events (sockets, the network 'change', online/offline) are hidden from that check, so updates made
// because of them are ordinary ones: React renders them in its usual short slices, and the page keeps answering
// even if a component keeps updating. Taps, key presses and everything else are unchanged.
//
// Debug test (?debug=1&fix=off): without this, to see on the phone whether the freeze comes back.

import { isFixTestOff } from './debug-console';

type TEventGetter = () => Event | undefined;

/** A browser event about the network or a socket rather than something the user did. */
export const isNetworkEvent = (event: Event | undefined): boolean => {
    const target = event?.target;
    if (!target) return false;
    if (typeof WebSocket !== 'undefined' && target instanceof WebSocket) return true;
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    if (connection && target === connection) return true;
    return target === window && (event.type === 'online' || event.type === 'offline');
};

let installed = false;

export const installNetworkEventPriority = (): boolean => {
    if (installed || typeof window === 'undefined' || isFixTestOff()) return false;
    const descriptor = Object.getOwnPropertyDescriptor(window, 'event');
    if (!descriptor?.get || !descriptor.configurable) return false;
    const get = descriptor.get as TEventGetter;
    Object.defineProperty(window, 'event', {
        configurable: true,
        enumerable: descriptor.enumerable,
        set: descriptor.set,
        get() {
            const event = get.call(window);
            return isNetworkEvent(event) ? undefined : event;
        },
    });
    installed = true;
    return true;
};

installNetworkEventPriority();
