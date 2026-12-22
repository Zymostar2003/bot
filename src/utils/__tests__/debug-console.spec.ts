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

describe('test without outside scripts', () => {
    beforeEach(() => {
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('is off by default, and never on without the debug console', () => {
        expect(load().areOutsideScriptsOff()).toBe(false);
        window.history.replaceState(null, '', '/?outside=off');
        expect(load().areOutsideScriptsOff()).toBe(false);
    });

    it('turns on with ?debug=1&outside=off, stays on for the tab, and off with ?outside=on', () => {
        window.history.replaceState(null, '', '/?debug=1&outside=off');
        expect(load().areOutsideScriptsOff()).toBe(true);
        window.history.replaceState(null, '', '/#chart');
        expect(load().areOutsideScriptsOff()).toBe(true);
        window.history.replaceState(null, '', '/?outside=on');
        expect(load().areOutsideScriptsOff()).toBe(false);
    });

    it('skips a script and says so only during the test', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        window.history.replaceState(null, '', '/?debug=1');
        expect(load().skipOutsideScript('Hotjar')).toBe(false);
        window.history.replaceState(null, '', '/?debug=1&outside=off');
        const mod = load();
        expect(mod.skipOutsideScript('Hotjar')).toBe(true);
        expect(mod.blackBoxText('').split('\n')).toEqual(
            expect.arrayContaining([
                'Outside scripts: OFF (test without them)',
                expect.stringMatching(/\[outside\] Hotjar not loaded \(test without outside scripts\)$/),
            ])
        );
        info.mockRestore();
    });
});

describe('test without the chat', () => {
    beforeEach(() => {
        window.sessionStorage.clear();
        window.history.replaceState(null, '', '/');
    });

    it('is off by default, and never on without the debug console', () => {
        expect(load().isChatTestOff()).toBe(false);
        window.history.replaceState(null, '', '/?chat=off');
        expect(load().isChatTestOff()).toBe(false);
    });

    it('turns on with ?debug=1&chat=off, stays on for the tab, and off with ?chat=on', () => {
        window.history.replaceState(null, '', '/?debug=1&chat=off');
        const mod = load();
        expect(mod.isChatTestOff()).toBe(true);
        expect(mod.areOutsideScriptsOff()).toBe(false);
        expect(mod.blackBoxText('').split('\n')).toContain('Chat connection: OFF (test without it)');
        window.history.replaceState(null, '', '/#chart');
        expect(load().isChatTestOff()).toBe(true);
        window.history.replaceState(null, '', '/?chat=on');
        expect(load().isChatTestOff()).toBe(false);
    });
});

describe('watcher record', () => {
    const at = (time: string) => new Date(`2026-12-19T${time}`).getTime();

    it('says the page code got stuck when the watcher ran on after it', () => {
        expect(load().describeWatch({ page_at: at('09:38:25'), watcher_at: at('09:46:30') })).toBe(
            "the page's code got stuck at 09:38:25; its watcher kept running until 09:46:30 (485s later)"
        );
    });

    it('says the whole tab stopped when both stopped together', () => {
        expect(load().describeWatch({ page_at: at('09:38:25'), watcher_at: at('09:38:26') })).toBe(
            'the page and its watcher both stopped at 09:38:26 (the tab was closed, or Chrome stopped the whole tab)'
        );
    });

    it('says unknown without a record', () => {
        expect(load().describeWatch(null)).toBe('unknown (no watcher record)');
    });
});

describe('debug console running', () => {
    const NativeWebSocket = window.WebSocket;

    class FakeSocket extends EventTarget {
        url: string;
        constructor(url: string) {
            super();
            this.url = url;
        }
    }

    beforeEach(() => {
        window.sessionStorage.clear();
        window.localStorage.clear();
        window.history.replaceState(null, '', '/?debug=1');
        window.WebSocket = FakeSocket as unknown as typeof WebSocket;
        jest.spyOn(console, 'info').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        jest.useFakeTimers();
    });

    afterEach(() => {
        window.WebSocket = NativeWebSocket;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    const start = async () => {
        let mod: typeof import('../debug-console') | undefined;
        jest.isolateModules(() => {
            jest.doMock('eruda', () => ({ __esModule: true, default: { init: jest.fn() } }));
            mod = require('../debug-console'); // eslint-disable-line @typescript-eslint/no-var-requires
        });
        const started = mod!.startDebugConsole();
        await jest.advanceTimersByTimeAsync(2000);
        await started;
        return mod!;
    };

    const saved = () => JSON.parse(window.localStorage.getItem('debug_blackbox') || '[]') as string[];

    it('saves each line at once, keeping the lines of the earlier load', async () => {
        window.localStorage.setItem('debug_blackbox', JSON.stringify(['09:38:25 [chart] chart socket closed']));
        const mod = await start();
        mod.debugLog('account', 'main socket closed: reconnecting');
        const lines = saved();
        expect(lines[0]).toBe('09:38:25 [chart] chart socket closed');
        expect(lines.some(line => line.endsWith('---- page loaded ----'))).toBe(true);
        expect(lines[lines.length - 1]).toMatch(/\[account\] main socket closed: reconnecting$/);
    });

    it("logs other services' sockets opening and closing, not Deriv's", async () => {
        await start();
        const outside = new window.WebSocket('wss://ws.hotjar.com/api/v2/client/ws');
        new window.WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
        outside.dispatchEvent(Object.assign(new Event('close'), { code: 1006 }));
        const lines = saved().join('\n');
        expect(lines).toMatch(/\[socket\] ws\.hotjar\.com: opening/);
        expect(lines).toMatch(/\[socket\] ws\.hotjar\.com: closed \(1006\)/);
        expect(lines).not.toMatch(/derivws/);
    });
});
