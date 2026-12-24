import { TReplayRun, TReplayTrade } from '../replay';
import { hourByHour, summarise } from '../summary';

const trade = (profit: number, stake = 1, exit_time = 0): TReplayTrade => ({
    run: 0,
    time: exit_time - 2,
    exit_time,
    contract_type: 'DIGITOVER',
    stake,
    profit,
    won: profit >= 0,
    legs: [],
});
const run = (profit: number, ended: TReplayRun['ended'] = 'stopped', note?: string): TReplayRun => ({
    start: 0,
    end: 0,
    trades: 1,
    profit,
    ended,
    note,
});

describe('past-ticks test summary', () => {
    it('adds up trades as the run panel does, with the worst drop from the highest point', () => {
        const summary = summarise(
            [
                trade(0.4, 1, 10),
                trade(0.4, 1, 20),
                trade(-1, 1, 30),
                trade(-2, 2, 40),
                trade(3.81, 4, 50),
                trade(0, 2, 60),
            ],
            [
                run(1.61, 'stopped', 'Kichele'),
                run(-10, 'stopped', 'Manyoya'),
                run(3, 'stopped', 'Kichele'),
                run(0.4, 'cut_off'),
            ]
        );
        expect(summary).toMatchObject({
            trades: 6,
            wins: 3,
            win_rate: 50,
            staked: 11,
            profit: 1.61,
            worst_drop: 3,
            biggest_stake: 4,
            longest_losing_streak: 2,
            finished_runs: 3,
            runs_in_profit: 2,
            runs_in_loss: 1,
            stop_notes: [
                { note: 'Kichele', runs: 2 },
                { note: 'Manyoya', runs: 1 },
            ],
        });
        expect(summary.per_100).toBeCloseTo(14.636, 3);
        expect(summary.average_run).toBeCloseTo(-1.797, 3);
        expect(summary.cut_off_run?.profit).toBe(0.4);
        expect(summary.curve.map(point => point.total)).toEqual([0.4, 0.8, -0.2, -2.2, 1.61, 1.61]);
        expect(summary.curve[0].time).toBe(10);
    });

    it('has no rates without trades', () => {
        expect(summarise([], [])).toMatchObject({
            trades: 0,
            win_rate: null,
            per_100: null,
            average_run: null,
            worst_drop: 0,
        });
    });

    it('adds up each hour of the test, with the running total', () => {
        const hours = hourByHour(
            [trade(0.4, 1, 3600 + 10), trade(-1, 1, 3600 + 3000), trade(3.81, 4, 3 * 3600 + 5)],
            2,
            epoch => Math.floor(epoch / 3600) * 3600
        );
        expect(hours).toEqual([
            { start: 3600, trades: 2, profit: -0.6, total: -0.6 },
            { start: 3 * 3600, trades: 1, profit: 3.81, total: 3.21 },
        ]);
    });
});
