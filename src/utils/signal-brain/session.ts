// The AI node running live on one asset (the Agent tab). On every new tick it:
//  1. scores the previous tick's votes against the digit that just came in, and teaches the shared
//     memory (so the Scanner learns from it too); ready calls also go on the live record;
//  2. re-runs every branch on the latest ticks and carries each pick's hold count forward.

import {
    analyseBrain,
    heldOf,
    isWin,
    replayBrain,
    TBrainPick,
    TBrainReport,
    TReplay,
    TScannerScores,
    TSourceId,
    VOTE_DEADBAND,
    voteScore,
} from './brain';
import { brainMemory } from './memory';

// The replay covers ~700 past ticks; refreshing it every few ticks is plenty.
const REPLAY_EVERY = 5;

export class BrainSession {
    readonly symbol: string;
    private held: ReturnType<typeof heldOf> = {};
    private pending: TBrainPick[] = [];
    private replay: TReplay | null = null;
    private ticks_since_replay = 0;

    private ready_ticks?: number;

    constructor(symbol: string, ready_ticks?: number) {
        this.symbol = symbol;
        this.ready_ticks = ready_ticks;
    }

    update(digits: number[], scanner?: TScannerScores): TBrainReport {
        const latest = digits[digits.length - 1];
        if (latest !== undefined) this.scorePending(latest);

        if (!this.replay || ++this.ticks_since_replay >= REPLAY_EVERY) {
            this.replay = replayBrain(digits);
            this.ticks_since_replay = 0;
        }
        const report = analyseBrain({
            digits,
            scanner,
            learned: brainMemory.tallies(this.symbol),
            replay: this.replay,
            held: this.held,
            ready_ticks: this.ready_ticks,
        });
        this.held = heldOf(report);
        this.pending = report.picks;
        return report;
    }

    private scorePending(digit: number) {
        this.pending.forEach(p => {
            const won = isWin(p, digit);
            const scores: Partial<Record<TSourceId, number>> = {};
            p.votes.forEach(v => {
                if (Math.abs(v.value) >= VOTE_DEADBAND) scores[v.id] = voteScore(v.value, won, p.fair / 100);
            });
            brainMemory.learn(this.symbol, scores);
            if (p.level === 'ready') brainMemory.addResult(this.symbol, won);
        });
        this.pending = [];
    }
}
