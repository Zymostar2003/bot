// Writes one row per tick for one asset: resolves the previous row with the digit that just came in
// (so its forecasts get a won / lost), then stores the new row. The newest rows are also kept in
// memory (`recent`) so the panels and the Copilot can read them without waiting on the database.

import { buildRecord, resolveRecord, TRecordInput, TTickRecord } from './record';
import { TAgentStore } from './store';

export const RECENT_KEEP = 2000;

export class TickRecorder {
    readonly symbol: string;
    private store: TAgentStore | null = null;
    private previous: TTickRecord | null = null;
    private previous_pcts: number[][] | null = null;
    /** Newest first. */
    recent: TTickRecord[] = [];

    constructor(symbol: string, store: Promise<TAgentStore> | TAgentStore) {
        this.symbol = symbol;
        Promise.resolve(store)
            .then(async s => {
                this.store = s;
                // Pick up where the last visit left off on this asset.
                const stored = await s.recent(symbol, RECENT_KEEP);
                const seen = new Set(this.recent.map(r => r.id));
                this.recent = [...this.recent, ...stored.filter(r => !seen.has(r.id))].slice(0, RECENT_KEEP);
            })
            .catch(() => {
                this.store = null;
            });
    }

    record(input: Omit<TRecordInput, 'symbol' | 'previous_pcts'>): TTickRecord | null {
        if (this.previous && input.epoch <= this.previous.epoch) return null; // a repeat of the same tick
        const row = buildRecord({ ...input, symbol: this.symbol, previous_pcts: this.previous_pcts });
        if (this.previous) {
            const resolved = resolveRecord(this.previous, input.digit);
            this.recent[0] = resolved;
            this.store?.put(resolved).catch(() => undefined);
        }
        this.recent.unshift(row);
        if (this.recent.length > RECENT_KEEP) this.recent.length = RECENT_KEEP;
        this.store?.put(row).catch(() => undefined);
        this.previous = row;
        this.previous_pcts = input.window_pcts;
        return row;
    }

    /** Rows stored for this asset (falls back to the rows in memory). */
    async count() {
        return this.store ? this.store.count(this.symbol).catch(() => this.recent.length) : this.recent.length;
    }

    /** Up to `limit` rows for this asset, newest first, from the database when there is one. */
    async rows(limit: number) {
        if (!this.store) return this.recent.slice(0, limit);
        return this.store.recent(this.symbol, limit).catch(() => this.recent.slice(0, limit));
    }

    async clear() {
        this.recent = [];
        this.previous = null;
        this.previous_pcts = null;
        await this.store?.clear(this.symbol).catch(() => undefined);
    }

    get kind() {
        return this.store?.kind ?? 'memory';
    }
}
