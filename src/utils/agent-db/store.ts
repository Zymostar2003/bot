// Where the tick records live: the browser's IndexedDB (kept across visits, on this device only),
// or memory when IndexedDB isn't available (private windows in some browsers, tests).
// The oldest rows are dropped past MAX_ROWS so the database can't grow without limit.

import type { TTickRecord } from './record';

export const MAX_ROWS = 50000;
const DB_NAME = 'deltaprime-agent';
const STORE = 'ticks';
const DB_VERSION = 1;

export type TAgentStore = {
    put: (record: TTickRecord) => Promise<void>;
    /** Newest first. */
    recent: (symbol: string, limit: number) => Promise<TTickRecord[]>;
    count: (symbol?: string) => Promise<number>;
    clear: (symbol?: string) => Promise<void>;
    readonly kind: 'indexeddb' | 'memory';
};

export const createMemoryStore = (max_rows = MAX_ROWS): TAgentStore => {
    const rows = new Map<string, TTickRecord>();
    const prune = () => {
        if (rows.size <= max_rows) return;
        const oldest = [...rows.values()].sort((a, b) => a.epoch - b.epoch).slice(0, rows.size - max_rows);
        oldest.forEach(r => rows.delete(r.id));
    };
    return {
        kind: 'memory',
        async put(record) {
            rows.set(record.id, record);
            prune();
        },
        async recent(symbol, limit) {
            return [...rows.values()]
                .filter(r => r.symbol === symbol)
                .sort((a, b) => b.epoch - a.epoch)
                .slice(0, limit);
        },
        async count(symbol) {
            return symbol ? [...rows.values()].filter(r => r.symbol === symbol).length : rows.size;
        },
        async clear(symbol) {
            if (!symbol) rows.clear();
            else [...rows.values()].filter(r => r.symbol === symbol).forEach(r => rows.delete(r.id));
        },
    };
};

const request = <T>(req: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

const openDb = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE)) {
                const store = db.createObjectStore(STORE, { keyPath: 'id' });
                store.createIndex('symbol_epoch', ['symbol', 'epoch']);
                store.createIndex('epoch', 'epoch');
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });

export const createIndexedDbStore = async (max_rows = MAX_ROWS): Promise<TAgentStore> => {
    const db = await openDb();
    let writes = 0;
    const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);

    // Drops the oldest rows past max_rows. Checked every 500 writes, not on each one.
    const prune = async () => {
        const total = await request(tx('readonly').count());
        let extra = total - max_rows;
        if (extra <= 0) return;
        const cursor_req = tx('readwrite').index('epoch').openCursor();
        await new Promise<void>((resolve, reject) => {
            cursor_req.onsuccess = () => {
                const cursor = cursor_req.result;
                if (!cursor || extra <= 0) return resolve();
                cursor.delete();
                extra -= 1;
                cursor.continue();
            };
            cursor_req.onerror = () => reject(cursor_req.error);
        });
    };

    const range = (symbol: string) => IDBKeyRange.bound([symbol, -Infinity], [symbol, Infinity]);

    return {
        kind: 'indexeddb',
        async put(record) {
            await request(tx('readwrite').put(record));
            writes += 1;
            if (writes % 500 === 0) await prune();
        },
        async recent(symbol, limit) {
            const out: TTickRecord[] = [];
            const cursor_req = tx('readonly').index('symbol_epoch').openCursor(range(symbol), 'prev');
            return new Promise((resolve, reject) => {
                cursor_req.onsuccess = () => {
                    const cursor = cursor_req.result;
                    if (!cursor || out.length >= limit) return resolve(out);
                    out.push(cursor.value as TTickRecord);
                    cursor.continue();
                };
                cursor_req.onerror = () => reject(cursor_req.error);
            });
        },
        async count(symbol) {
            const store = tx('readonly');
            return request(symbol ? store.index('symbol_epoch').count(range(symbol)) : store.count());
        },
        async clear(symbol) {
            if (!symbol) {
                await request(tx('readwrite').clear());
                return;
            }
            const cursor_req = tx('readwrite').index('symbol_epoch').openCursor(range(symbol));
            await new Promise<void>((resolve, reject) => {
                cursor_req.onsuccess = () => {
                    const cursor = cursor_req.result;
                    if (!cursor) return resolve();
                    cursor.delete();
                    cursor.continue();
                };
                cursor_req.onerror = () => reject(cursor_req.error);
            });
        },
    };
};

let shared: Promise<TAgentStore> | null = null;

// The one store the app uses: IndexedDB when it opens, memory otherwise.
export const getAgentStore = (): Promise<TAgentStore> => {
    if (!shared) {
        shared =
            typeof indexedDB === 'undefined'
                ? Promise.resolve(createMemoryStore())
                : createIndexedDbStore().catch(() => createMemoryStore());
    }
    return shared;
};
