// The Copilot's own analyst: answers from the tick database and the AI node without any outside
// service, so the Copilot always works. When the Gemini model is set up (see server/copilot), the
// same facts are sent to it as context (buildContext) and it writes the answer instead.

import { signalText } from '@/utils/agent/average-analysis';
import { forecastAccuracy, GROUP_NAME, GROUPS, leadChanges, shiftSummary } from '@/utils/agent-db/analysis';
import type { TTickRecord } from '@/utils/agent-db/record';
import type { TBrainReport } from '@/utils/signal-brain/brain';

export type TCopilotSnapshot = {
    symbol: string;
    symbol_name: string;
    /** Newest first. */
    records: TTickRecord[];
    report: TBrainReport | null;
    stored_rows: number;
};

export type TIntent = 'summary' | 'balance' | 'forecast' | 'shifts' | 'risk';

export const QUICK_ACTIONS: { intent: TIntent; label: string; question: string }[] = [
    { intent: 'summary', label: 'Analyse now', question: 'Analyse the digits on this asset right now.' },
    { intent: 'balance', label: 'Balance', question: 'Which side is the market balancing towards?' },
    { intent: 'forecast', label: 'Forecast accuracy', question: 'How accurate have the future probabilities been?' },
    { intent: 'shifts', label: 'Window shifts', question: 'Which rolling windows are shifting most?' },
    { intent: 'risk', label: 'Risk', question: 'How should I manage risk right now?' },
];

export const intentOf = (question: string): TIntent | null => {
    const q = question.toLowerCase();
    if (/(accura|calibrat|forecast|probab|right|hit rate|win rate|predict)/.test(q)) return 'forecast';
    if (/(balanc|revert|lead|side|follow)/.test(q)) return 'balance';
    if (/(shift|window|moving|move|momentum|trend)/.test(q)) return 'shifts';
    if (/(risk|stake|lose|loss|martingale|money|bankroll)/.test(q)) return 'risk';
    if (/(analy|now|signal|call|what|should|summar|status)/.test(q)) return 'summary';
    return null;
};

const pct = (n: number) => `${n.toFixed(1)}%`;
const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}`;

const summary = (s: TCopilotSnapshot) => {
    const latest = s.records[0];
    const lines = [
        `**${s.symbol_name}** · last digit **${latest?.digit ?? '–'}** · ${s.records.length} ticks in memory`,
    ];
    if (!s.report || !s.report.picks.length) return [...lines, '* Still gathering ticks (the AI node needs 1000).'];
    s.report.picks.forEach(p => {
        const status =
            p.level === 'ready'
                ? '**ready**'
                : p.is_candidate
                  ? `confirming ${p.held}/10`
                  : p.level === 'watch'
                    ? 'watch'
                    : 'wait';
        lines.push(
            `* ${GROUP_NAME[p.group]}: leader ${signalText(p.av)} (${signed(p.av.edge)} pp, ${p.forecast.phase}) → call **${signalText(p)}** (${p.forecast.mode}) ${pct(p.chance)} vs fair ${pct(p.fair)} · ${status}`
        );
    });
    const best = s.report.best;
    lines.push(
        best?.level === 'ready'
            ? `* Best call: **${signalText(best)}** – ${best.agree}/${best.votes.length} branches agree.`
            : '* No ready call: wait for the branches to line up.'
    );
    return lines;
};

const balance = (s: TCopilotSnapshot) => {
    if (!s.report) return ['* Not enough ticks yet.'];
    const changes = leadChanges(s.records.slice(0, 300));
    const lines = ['**How the market is balanced**'];
    s.report.picks.forEach(p => {
        const f = p.forecast;
        lines.push(
            `* ${GROUP_NAME[p.group]}: ${signalText(p.av)} leads by ${signed(p.av.edge)} pp and is **${f.phase}**. ` +
                (f.samples
                    ? `After ${f.samples} setups like this, ${f.mode === 'follow' ? 'the leader' : 'the other side'} came next ${pct(f.rate)} (fair ${pct(f.fair)}) → **${f.mode}**.`
                    : 'No past setups like this yet.') +
                ` Lead changed ${changes[p.group]}× in the last 300 ticks.`
        );
    });
    return lines;
};

const forecast = (s: TCopilotSnapshot) => {
    const acc = forecastAccuracy(s.records);
    const lines = [`**Forecast accuracy** (${s.records.length} ticks here, ${s.stored_rows} stored)`];
    GROUPS.forEach(g => {
        const a = acc[g];
        if (!a.all.n) return;
        const ready = a.ready.n
            ? `ready calls ${a.ready.n}: said ${pct(a.ready.predicted)}, won ${pct(a.ready.actual)} (fair ${pct(a.ready.fair)})`
            : 'no ready calls yet';
        lines.push(
            `* ${GROUP_NAME[g]}: all ticks said ${pct(a.all.predicted)}, won ${pct(a.all.actual)} (fair ${pct(a.all.fair)}); ${ready}`
        );
    });
    if (lines.length === 1) lines.push('* No resolved forecasts yet. Every tick adds one.');
    else lines.push('* Won close to fair means no real edge on this asset right now.');
    return lines;
};

const shifts = (s: TCopilotSnapshot) => {
    const recent = s.records.slice(0, 100);
    const lines = [`**Share shifts over the last ${recent.length} ticks**`];
    shiftSummary(recent).forEach(w => {
        lines.push(
            `* ${w.window}: average move ${w.avg_abs.toFixed(2)} pp per tick; digit **${w.mover}** moved most (${signed(w.moved)} pp)`
        );
    });
    lines.push('* Short windows (50, 100) swing far more than long ones (1000): that is normal sampling noise.');
    return lines;
};

const risk = (s: TCopilotSnapshot) => {
    const best = s.report?.best;
    const acc = forecastAccuracy(s.records);
    const ready = GROUPS.map(g => acc[g].ready).filter(a => a.n >= 20);
    const beating = ready.some(a => a.actual > a.fair + 2);
    return [
        '**Risk**',
        best?.level === 'ready'
            ? `* There is a ready call (${signalText(best)}), but treat it as a small edge at best.`
            : '* No ready call now: not trading is a valid choice.',
        beating
            ? '* Some ready calls have beaten fair here; keep checking, it can fade.'
            : '* Ready calls have not clearly beaten fair here yet.',
        '* Use a fixed small stake, set a daily loss limit and stop after a few losses in a row.',
        '* Avoid martingale: doubling after losses grows losses faster than wins.',
    ];
};

export const answerLocally = (intent: TIntent, s: TCopilotSnapshot): string => {
    const make = { summary, balance, forecast, shifts, risk }[intent];
    return make(s).join('\n');
};

// What the Gemini model is told about the asset, kept short.
export const buildContext = (s: TCopilotSnapshot) =>
    [
        `Asset: ${s.symbol_name} (${s.symbol}). Digits on Deriv synthetic indices come from a random number generator.`,
        ...summary(s),
        ...balance(s),
        ...forecast(s),
        ...shifts(s),
    ]
        .join('\n')
        .replace(/\*\*/g, '')
        .slice(0, 6000);
