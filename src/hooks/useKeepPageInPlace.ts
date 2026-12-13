import { useEffect } from 'react';

// On phones the page itself never needs to scroll: every tab scrolls inside its own panel. The page still moves
// when the keyboard opens (the browser pans to the field being typed in) or the address bar shows and hides,
// which pushes the header and the account balance off the top until the page is reloaded. This puts the page back
// once typing ends, and closes a Bot Builder value editor when the keyboard is put away (the Android back
// button), so the keyboard does not keep coming back for a field that is still being edited.

const KEYBOARD_SHARE = 0.75; // the viewport is this much of its full height or less while the keyboard is up

const isEditable = (element: Element | null) =>
    !!element &&
    (element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement ||
        (element as HTMLElement).isContentEditable);

const closeBlocklyEditor = () => {
    const blockly = (
        window as unknown as { Blockly?: { WidgetDiv?: { isVisible?: () => boolean; hide?: () => void } } }
    ).Blockly;
    if (blockly?.WidgetDiv?.isVisible?.()) blockly.WidgetDiv.hide?.();
};

const resetPage = () => {
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0;
    if (document.body.scrollTop) document.body.scrollTop = 0;
};

export const useKeepPageInPlace = (is_enabled: boolean) => {
    useEffect(() => {
        if (!is_enabled) return undefined;
        const viewport = window.visualViewport;
        let full_height = viewport?.height ?? window.innerHeight;
        let was_keyboard_open = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const isTyping = () => isEditable(document.activeElement);
        const resetSoon = () => {
            clearTimeout(timer);
            timer = setTimeout(() => !isTyping() && resetPage(), 150);
        };

        const onViewportResize = () => {
            const height = viewport?.height ?? window.innerHeight;
            const is_keyboard_open = height < full_height * KEYBOARD_SHARE;
            if (!is_keyboard_open) full_height = Math.max(full_height, height);
            if (was_keyboard_open && !is_keyboard_open && isTyping()) {
                // The keyboard was put away while a field still has focus: finish editing so it stays down.
                closeBlocklyEditor();
                (document.activeElement as HTMLElement | null)?.blur?.();
            }
            was_keyboard_open = is_keyboard_open;
            resetSoon();
        };
        const onOrientationChange = () => {
            full_height = 0;
            setTimeout(() => {
                full_height = viewport?.height ?? window.innerHeight;
            }, 500);
        };
        const onScroll = () => !isTyping() && resetSoon();

        viewport?.addEventListener('resize', onViewportResize);
        window.addEventListener('resize', onViewportResize);
        window.addEventListener('orientationchange', onOrientationChange);
        window.addEventListener('scroll', onScroll, { passive: true });
        document.addEventListener('focusout', resetSoon);
        resetPage();

        return () => {
            clearTimeout(timer);
            viewport?.removeEventListener('resize', onViewportResize);
            window.removeEventListener('resize', onViewportResize);
            window.removeEventListener('orientationchange', onOrientationChange);
            window.removeEventListener('scroll', onScroll);
            document.removeEventListener('focusout', resetSoon);
        };
    }, [is_enabled]);
};

export default useKeepPageInPlace;
