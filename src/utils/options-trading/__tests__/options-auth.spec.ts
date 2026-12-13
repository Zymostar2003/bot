const SESSION_KEY = 'deriv_options_session';

const loadModule = () => {
    let mod: typeof import('../options-auth') | undefined;
    jest.isolateModules(() => {
        mod = jest.requireActual('../options-auth');
    });
    return mod!;
};

jest.mock('@/components/shared', () => ({ getAppId: () => 1089 }));

describe('options-auth session', () => {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
    });

    it('keeps the login after the tab closes, then forgets it on log out', () => {
        const first = loadModule();
        first.setOptionsAccessToken('ory_at_x', 3600);
        expect(JSON.parse(localStorage.getItem(SESSION_KEY)!).token).toBe('ory_at_x');
        // A new tab has empty sessionStorage but sees the saved login.
        sessionStorage.clear();

        const reloaded = loadModule();
        expect(reloaded.hasOptionsAccessToken()).toBe(true);

        reloaded.setOptionsAccessToken(null);
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
    });

    it('drops an expired or malformed saved login', () => {
        localStorage.setItem(SESSION_KEY, JSON.stringify({ token: 'old', expires_at: Date.now() - 1 }));
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
        expect(localStorage.getItem(SESSION_KEY)).toBeNull();

        localStorage.setItem(SESSION_KEY, '{not json');
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
    });

    it('moves a login saved per tab by an earlier version', () => {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: 'ory_at_tab', expires_at: Date.now() + 60000 }));
        expect(loadModule().hasOptionsAccessToken()).toBe(true);
        expect(JSON.parse(localStorage.getItem(SESSION_KEY)!).token).toBe('ory_at_tab');
        expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    });

    it('follows a log out in another tab', () => {
        const mod = loadModule();
        mod.setOptionsAccessToken('ory_at_x', 3600);
        const changed = jest.fn();
        mod.onOptionsAuthChange(changed);
        localStorage.removeItem(SESSION_KEY);
        window.dispatchEvent(new StorageEvent('storage', { key: SESSION_KEY, newValue: null }));
        expect(mod.hasOptionsAccessToken()).toBe(false);
        expect(changed).toHaveBeenCalled();
    });
});
