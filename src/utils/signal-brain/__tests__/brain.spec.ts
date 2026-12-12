import {
    analyseBrain,
    CONFIRM_TICKS,
    heldOf,
    learnedWeights,
    replayBrain,
    TBrainReport,
    voteScore,
    winningDigits,
} from '../brain';
import { brainMemory } from '../memory';
import { mergeWithBrain } from '../scanner-bridge';
import { BrainSession } from '../session';

const rng = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};

// Fair digits: every digit equally likely.
const fairDigits = (n: number, seed = 1) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => Math.floor(r() * 10));
};

// Odd digits come up 60% of the time.
const oddHeavy = (n: number, seed = 2) => {
    const r = rng(seed);
    return Array.from({ length: n }, () => {
        const odd = r() < 0.6;
        const k = Math.floor(r() * 5);
        return odd ? 2 * k + 1 : 2 * k;
    });
};

describe('signal brain', () => {
    afterEach(() => brainMemory.clear());

    it('knows which digits win each contract', () => {
        expect(winningDigits('DIGITEVEN', null)).toEqual([0, 2, 4, 6, 8]);
        expect(winningDigits('DIGITOVER', 6)).toEqual([7, 8, 9]);
        expect(winningDigits('DIGITUNDER', 3)).toEqual([0, 1, 2]);
        expect(winningDigits('DIGITDIFF', 4)).toHaveLength(9);
    });

    it('backs a real, steady bias with every branch and calls it ready', () => {
        const report = analyseBrain({ digits: oddHeavy(1200) });
        const eo = report.picks.find(p => p.group === 'evenodd')!;
        expect(eo.contract).toBe('DIGITODD');
        expect(eo.consensus).toBeGreaterThan(0.3);
        expect(eo.votes.find(v => v.id === 'stats')!.value).toBeGreaterThan(0.5);
        expect(eo.votes.find(v => v.id === 'history')!.value).toBeGreaterThan(0);
        expect(eo.level).toBe('ready'); // a snapshot needs no hold
        expect(report.best?.group).toBe('evenodd');
    });

    it('stays quiet on fair digits most of the time', () => {
        let ready = 0;
        let runs = 0;
        for (let seed = 1; seed <= 12; seed++) {
            const report = analyseBrain({ digits: fairDigits(1200, seed) });
            report.picks.forEach(p => {
                runs += 1;
                if (p.level === 'ready') ready += 1;
            });
        }
        expect(ready / runs).toBeLessThan(0.15);
    });

    it('the self-check finds no edge on fair digits and a real one on biased digits', () => {
        const fair = replayBrain(fairDigits(1200, 5)).checks.evenodd;
        const biased = replayBrain(oddHeavy(1200, 5)).checks.evenodd;
        const z = (c: typeof fair) => (c.hits - c.expected) / Math.sqrt(Math.max(c.variance, 1e-9));
        expect(Math.abs(z(fair))).toBeLessThan(3);
        expect(biased.calls).toBeGreaterThan(50);
        expect(z(biased)).toBeGreaterThan(2);
    });

    it('gives a branch more say once it has been right, and less once wrong', () => {
        const good = { stats: { n: 100, s: 30 } };
        const bad = { stats: { n: 100, s: -30 } };
        expect(learnedWeights(good).stats).toBeGreaterThan(learnedWeights({}).stats);
        expect(learnedWeights(bad).stats).toBeLessThan(learnedWeights({}).stats);
        expect(voteScore(0.5, true, 0.5)).toBeGreaterThan(0);
        expect(voteScore(-0.5, true, 0.5)).toBeLessThan(0);
    });

    it('needs a pick to hold for CONFIRM_TICKS ticks live before it is ready', () => {
        const digits = oddHeavy(1200);
        let held = {};
        let report: TBrainReport | null = null;
        for (let i = 0; i < CONFIRM_TICKS; i++) {
            report = analyseBrain({ digits, held });
            const eo = report.picks.find(p => p.group === 'evenodd')!;
            expect(eo.level).toBe(i + 1 >= CONFIRM_TICKS ? 'ready' : 'watch');
            held = heldOf(report);
        }
    });

    it('learns live in a session and shares it through memory', () => {
        const session = new BrainSession('R_TEST');
        const digits = oddHeavy(1300);
        for (let n = 1200; n < 1260; n++) session.update(digits.slice(0, n));
        const t = brainMemory.tallies('R_TEST');
        expect(t.av.n).toBeGreaterThan(10);
        const { wins, losses } = brainMemory.record('R_TEST');
        expect(wins + losses).toBeGreaterThan(0);
    });

    it('lets the Scanner hold back a result the node disagrees with', () => {
        const report = analyseBrain({ digits: oddHeavy(1200) });
        const even = mergeWithBrain('DIGITEVEN', { score: 70, dir: 'EVEN', reasons: [], quality: 'SIGNAL' }, report);
        expect(even.brain?.stance).toBe('against');
        expect(even.res.quality).toBe('WATCH');
        expect(even.res.score).toBeLessThan(70);
        const odd = mergeWithBrain('DIGITODD', { score: 58, dir: 'ODD', reasons: [], quality: 'WATCH' }, report);
        expect(odd.brain?.stance).toBe('agree');
        expect(odd.res.reasons[0]).toMatch(/AI node agrees/);
    });

    it('is quick enough to run on every tick', () => {
        const digits = fairDigits(1200, 9);
        const t0 = Date.now();
        for (let i = 0; i < 5; i++) analyseBrain({ digits });
        expect((Date.now() - t0) / 5).toBeLessThan(150);
    });
});
