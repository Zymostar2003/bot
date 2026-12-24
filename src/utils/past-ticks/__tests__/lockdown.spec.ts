import { BLOCKED_GLOBALS, loadsOtherCode, lockDown } from '../lockdown';

describe('test sandbox', () => {
    // A worker global: its interface objects on itself, its methods and accessors on its prototypes.
    const workerLike = () => {
        const worker_scope_prototype = {};
        Object.defineProperty(worker_scope_prototype, 'indexedDB', { get: () => ({}), configurable: true });
        Object.defineProperty(worker_scope_prototype, 'navigator', { get: () => ({}), configurable: true });
        Object.assign(worker_scope_prototype, { fetch: () => 0, importScripts: () => 0 });
        const dedicated_prototype = Object.create(worker_scope_prototype, {
            postMessage: { value: () => 0, configurable: true, writable: true },
        });
        const scope = Object.create(dedicated_prototype) as Record<string, unknown>;
        Object.assign(scope, { WebSocket: class {}, XMLHttpRequest: class {}, Math, JSON });
        return scope;
    };

    it('takes away every way to reach the network, storage or the page', () => {
        const scope = workerLike();
        lockDown(scope);
        BLOCKED_GLOBALS.forEach(name => expect(scope[name]).toBeUndefined());
        expect(scope.Math).toBe(Math);
        expect(scope.JSON).toBe(JSON);
    });

    it('refuses to go on if one of them stays', () => {
        const scope = workerLike();
        Object.defineProperty(scope, 'fetch', { value: () => 0, configurable: false, writable: false });
        expect(() => lockDown(scope)).toThrow('Could not close fetch for the test.');
    });

    it('spots code that loads other code', () => {
        expect(loadsOtherCode("import('https://example.com/x.js')")).toBe(true);
        expect(loadsOtherCode('var a = import.meta.url;')).toBe(true);
        expect(loadsOtherCode("Bot.notify({ message: 'Important update' });")).toBe(false);
    });
});
