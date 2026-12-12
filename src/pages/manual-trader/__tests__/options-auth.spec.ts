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
    beforeEach(() => sessionStorage.clear());

    it('keeps the login for this tab across a reload, then forgets it on log out', () => {
        const first = loadModule();
        first.setOptionsAccessToken('ory_at_x', 3600);
        expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).token).toBe('ory_at_x');

        const reloaded = loadModule();
        expect(reloaded.hasOptionsAccessToken()).toBe(true);

        reloaded.setOptionsAccessToken(null);
        expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
    });

    it('drops an expired or malformed saved login', () => {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: 'old', expires_at: Date.now() - 1 }));
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
        expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

        sessionStorage.setItem(SESSION_KEY, '{not json');
        expect(loadModule().hasOptionsAccessToken()).toBe(false);
    });
});
