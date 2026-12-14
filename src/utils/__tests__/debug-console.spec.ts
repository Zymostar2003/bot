const load = () => {
    let mod: typeof import('../debug-console') | undefined;
    jest.isolateModules(() => {
        mod = require('../debug-console'); // eslint-disable-line @typescript-eslint/no-var-requires
    });
    return mod!;
};

describe('debug console switch', () => {
    beforeEach(() => {
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('is off by default', () => {
        expect(load().isDebugMode()).toBe(false);
    });

    it('turns on with ?debug=1 and stays on for later loads of the tab', () => {
        window.history.replaceState(null, '', '/?debug=1');
        expect(load().isDebugMode()).toBe(true);
        window.history.replaceState(null, '', '/#dashboard');
        expect(load().isDebugMode()).toBe(true);
    });

    it('turns off with ?debug=0', () => {
        window.sessionStorage.setItem('debug_console', '1');
        window.history.replaceState(null, '', '/?debug=0');
        expect(load().isDebugMode()).toBe(false);
    });

    it('logs nothing when off', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        load().debugLog('network', 'offline -> online');
        expect(info).not.toHaveBeenCalled();
        info.mockRestore();
    });
});
