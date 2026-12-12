// Remembers the last main tab (by its address name, e.g. 'agent') so the app reopens there when it is
// opened without a tab in the address. Names, not indexes, so reordering tabs can't send users elsewhere.
const LAST_TAB_KEY = 'deltaprime_last_tab';

export const getLastTab = (): string | null => {
    try {
        return localStorage.getItem(LAST_TAB_KEY);
    } catch {
        return null;
    }
};

export const saveLastTab = (name: string) => {
    try {
        localStorage.setItem(LAST_TAB_KEY, name);
    } catch {
        // Storage unavailable: the app just opens on the default tab next time.
    }
};
