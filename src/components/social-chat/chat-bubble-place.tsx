import React from 'react';

// Where the community chat's bubble goes on phones. It docks at the end of the bot's Run bar when that bar is on
// screen: the bar is pinned to the bottom with nothing of the page under it, so the bubble covers no button, chart
// or number there. (Floating over the page, it covered the AI Copilot's Send button.) Screens without the Run bar
// get the bubble floating in the corner, unless their own buttons fill that corner (DTrader's Buy button): those
// hide it while they show.

const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

let docks: HTMLElement[] = [];
const currentDock = () => docks[docks.length - 1] ?? null;

/** The place left for the bubble by the newest ChatBubbleDock on screen, or null when there is none. */
export const useChatBubbleDock = () => React.useSyncExternalStore(subscribe, currentDock, () => null);

/** A place for the chat bubble in a bar pinned to the bottom of a phone's screen (the Run bar). */
export const ChatBubbleDock = ({ className }: { className?: string }) => {
    const ref = React.useRef<HTMLDivElement>(null);
    // Before the first paint, so the bubble doesn't flash in the corner first.
    React.useLayoutEffect(() => {
        const dock = ref.current;
        if (!dock) return undefined;
        docks = [...docks, dock];
        notify();
        return () => {
            docks = docks.filter(d => d !== dock);
            notify();
        };
    }, []);
    return <div className={className} ref={ref} />;
};

let hidden_by = 0;
const isHidden = () => hidden_by > 0;

/** Hides the chat bubble until the returned function is called (calling it again does nothing). */
export const hideChatBubble = () => {
    hidden_by += 1;
    notify();
    let shown = false;
    return () => {
        if (shown) return;
        shown = true;
        hidden_by -= 1;
        notify();
    };
};

/** True while a screen on show has the chat bubble hidden. */
export const useIsChatBubbleHidden = () => React.useSyncExternalStore(subscribe, isHidden, () => false);

/** Hides the chat bubble while `hide` is true and the component using this is on screen. */
export const useHideChatBubble = (hide = true) => {
    React.useEffect(() => (hide ? hideChatBubble() : undefined), [hide]);
};
