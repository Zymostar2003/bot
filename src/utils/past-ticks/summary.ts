import { TReplayRun, TReplayTrade } from './replay';

export type TTestSummary = {
    trades: number;
    /** Trades that made money, as the run panel counts them (profit above 0). */
    wins: number;
    /** 0–100, or null without trades. */
    win_rate: number | null;
    staked: number;
    profit: number;
    /** Profit for every 100 staked, or null without trades. */
    per_100: number | null;
    /** The most the total fell below its highest point. */
    worst_drop: number;
    biggest_stake: number;
    longest_losing_streak: number;
    /** Runs the bot finished itself (Take Profit, Stop Loss or another stop); the one the ticks cut short is apart. */
    finished_runs: number;
    runs_in_profit: number;
    runs_in_loss: number;
    /** Average profit of a finished run, or null if none finished. */
    average_run: number | null;
    /** The run still going when the ticks ran out, if any. */
    cut_off_run: TReplayRun | null;
    /** How many finished runs ended with each message the bot showed (e.g. its Take Profit alert). */
    stop_notes: { note: string; runs: number }[];
    /** Total profit after each trade, for the chart. */
    curve: { time: number; total: number }[];
};

export const summarise = (trades: TReplayTrade[], runs: TReplayRun[], decimals = 2): TTestSummary => {
    const round = (value: number) => Number(value.toFixed(decimals));
    let total = 0;
    let peak = 0;
    let worst_drop = 0;
    let staked = 0;
    let wins = 0;
    let streak = 0;
    let longest_losing_streak = 0;
    let biggest_stake = 0;
    const curve = trades.map(trade => {
        total = round(total + trade.profit);
        staked = round(staked + trade.stake);
        peak = Math.max(peak, total);
        worst_drop = Math.max(worst_drop, round(peak - total));
        biggest_stake = Math.max(biggest_stake, trade.stake);
        if (trade.profit > 0) wins++;
        streak = trade.profit < 0 ? streak + 1 : 0;
        longest_losing_streak = Math.max(longest_losing_streak, streak);
        return { time: trade.exit_time, total };
    });
    const finished = runs.filter(run => run.ended !== 'cut_off');
    const notes = new Map<string, number>();
    finished.forEach(run => {
        if (run.note) notes.set(run.note, (notes.get(run.note) ?? 0) + 1);
    });
    return {
        trades: trades.length,
        wins,
        win_rate: trades.length ? (100 * wins) / trades.length : null,
        staked,
        profit: total,
        per_100: staked ? (100 * total) / staked : null,
        worst_drop,
        biggest_stake,
        longest_losing_streak,
        finished_runs: finished.length,
        runs_in_profit: finished.filter(run => run.profit > 0).length,
        runs_in_loss: finished.filter(run => run.profit < 0).length,
        average_run: finished.length ? finished.reduce((sum, run) => sum + run.profit, 0) / finished.length : null,
        cut_off_run: runs.find(run => run.ended === 'cut_off') ?? null,
        stop_notes: [...notes.entries()]
            .map(([note, count]) => ({ note, runs: count }))
            .sort((a, b) => b.runs - a.runs),
        curve,
    };
};

export type THour = { start: number; trades: number; profit: number; total: number };

/** The start of the local hour an epoch falls in. */
const localHour = (epoch: number) => {
    const date = new Date(epoch * 1000);
    date.setMinutes(0, 0, 0);
    return date.getTime() / 1000;
};

/** Trades, profit and the running total for each hour of the test, by when each trade ended. */
export const hourByHour = (trades: TReplayTrade[], decimals = 2, hourOf: (epoch: number) => number = localHour) => {
    const round = (value: number) => Number(value.toFixed(decimals));
    const hours: THour[] = [];
    let total = 0;
    trades.forEach(trade => {
        const start = hourOf(trade.exit_time);
        let hour = hours[hours.length - 1];
        if (!hour || hour.start !== start) {
            hour = { start, trades: 0, profit: 0, total };
            hours.push(hour);
        }
        total = round(total + trade.profit);
        hour.trades++;
        hour.profit = round(hour.profit + trade.profit);
        hour.total = total;
    });
    return hours;
};
