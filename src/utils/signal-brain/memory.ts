// What the AI node has learned live, shared by the Agent and the Scanner.
//
// The Agent scores every branch vote against the next digit as ticks arrive; those track records
// are kept here per asset, so the Scanner's next scan of that asset weighs the branches the same
// way. The Scanner in turn records its latest verdict per asset, which the Agent can show.
// Kept for this browser tab only (in memory), and old evidence fades so the weights follow the
// market as it is now.

import { SOURCE_IDS, TBrainLevel, TSourceId, TSourceTally } from './brain';

// Each new sample counts a little more than older ones: after ~350 samples old ones count half.
const DECAY = 0.998;

export type TScanNote = { at: number; text: string; level: TBrainLevel; score: number };

type TAssetMemory = {
    tallies: Record<TSourceId, TSourceTally>;
    wins: number;
    losses: number;
    scan?: TScanNote;
};

const store = new Map<string, TAssetMemory>();

const memoryOf = (symbol: string): TAssetMemory => {
    let m = store.get(symbol);
    if (!m) {
        m = {
            tallies: SOURCE_IDS.reduce(
                (acc, id) => {
                    acc[id] = { n: 0, s: 0 };
                    return acc;
                },
                {} as Record<TSourceId, TSourceTally>
            ),
            wins: 0,
            losses: 0,
        };
        store.set(symbol, m);
    }
    return m;
};

export const brainMemory = {
    tallies(symbol: string): Record<TSourceId, TSourceTally> {
        return memoryOf(symbol).tallies;
    },
    /** Adds one scored vote per branch (already turned into a score by voteScore). */
    learn(symbol: string, scores: Partial<Record<TSourceId, number>>) {
        const { tallies } = memoryOf(symbol);
        SOURCE_IDS.forEach(id => {
            tallies[id].n *= DECAY;
            tallies[id].s *= DECAY;
            const s = scores[id];
            if (s === undefined) return;
            tallies[id].n += 1;
            tallies[id].s += s;
        });
    },
    record(symbol: string) {
        const m = memoryOf(symbol);
        return { wins: m.wins, losses: m.losses };
    },
    addResult(symbol: string, won: boolean) {
        const m = memoryOf(symbol);
        if (won) m.wins += 1;
        else m.losses += 1;
    },
    noteScan(symbol: string, note: TScanNote) {
        memoryOf(symbol).scan = note;
    },
    lastScan(symbol: string): TScanNote | undefined {
        return store.get(symbol)?.scan;
    },
    clear() {
        store.clear();
    },
};
