import { TDigitGroup } from '@/utils/agent/average-analysis';
import { forecastAccuracy } from '@/utils/agent-db/analysis';
import { TGroupRow, TTickRecord } from '@/utils/agent-db/record';
import { TBrainPick } from '@/utils/signal-brain/brain';
import { CHECK_MS, COMMENT_EVERY_MS, CopilotChat, SIGNAL_MS } from '../chat-store';
import { askRemote } from '../client';
import { CopilotWatcher, DRIFT_EVERY, parsePick, TWatchAlert } from '../watch';

jest.mock('../client', () => ({ askRemote: jest.fn() }));
const ask_mock = askRemote as jest.MockedFunction<typeof askRemote>;

const flat = () => Array.from({ length: 5 }, () => new Array(10).fill(10));
const group = (patch: Partial<TGroupRow> = {}): TGroupRow => ({
    lead: 'Even',
    lead_edge: 3,
    phase: 'rising',
    mode: 'follow',
    call: 'Even',
    contract: 'DIGITEVEN',
    barrier: null,
    level: 'wait',
    chance: 52,
    fair: 50,
    consensus: 0.2,
    ...patch,
});
let epoch = 0;
const row = (eo: Partial<TGroupRow> = {}, shares = flat(), won?: boolean): TTickRecord => ({
    id: `R:${++epoch}`,
    symbol: 'R',
    epoch,
    quote: 0,
    digit: 0,
    shares,
    shifts: flat(),
    groups: { evenodd: { ...group(eo), won } } as Partial<Record<TDigitGroup, TGroupRow>>,
});

// Feeds rows (oldest first) through a watcher the way the Agent does: newest first, one per tick.
const feed = (watcher: CopilotWatcher, rows: TTickRecord[]) => {
    const recent: TTickRecord[] = [];
    const alerts: TWatchAlert[][] = [];
    rows.forEach(r => {
        recent.unshift(r);
        alerts.push(watcher.check(recent));
    });
    return alerts;
};

describe('Copilot watch', () => {
    it('stays quiet while nothing changes', () => {
        const alerts = feed(
            new CopilotWatcher(),
            Array.from({ length: 60 }, () => row())
        );
        expect(alerts.flat()).toEqual([]);
    });

    it('announces a lead change only once the new leader is clearly ahead, and not again for a while', () => {
        const alerts = feed(new CopilotWatcher(), [
            row(),
            row({ lead: 'Odd', lead_edge: 1.5 }), // below the 2 pp minimum: no alert
            row({ lead: 'Odd', lead_edge: 2.5 }),
            row({ lead: 'Even', lead_edge: 2.5 }), // flips straight back: inside the cooldown
        ]);
        expect(alerts[1]).toEqual([]);
        expect(alerts[2].map(a => a.text)).toEqual(['Even/Odd now leaning **ODD**']);
        // The lean carries its trade, so the alert can open the bot set to it.
        expect(alerts[2][0].pick).toEqual({ contract: 'DIGITODD', barrier: null, word: 'ODD' });
        expect(alerts[3]).toEqual([]);
    });

    it('reads the trade out of a lean', () => {
        expect(parsePick('Under 6')).toEqual({ contract: 'DIGITUNDER', barrier: 6, word: 'UNDER 6' });
        expect(parsePick('Over 2')).toEqual({ contract: 'DIGITOVER', barrier: 2, word: 'OVER 2' });
        expect(parsePick('Even')).toEqual({ contract: 'DIGITEVEN', barrier: null, word: 'EVEN' });
        expect(parsePick('Differs 7')).toEqual({ contract: 'DIGITDIFF', barrier: 7, word: 'DIFFERS 7' });
        // Not a trade, a missing or extra digit, or one Deriv refuses.
        ['Rising', 'Over', 'Even 3', 'Over 9', 'Under 0', ''].forEach(label => expect(parsePick(label)).toBeNull());
    });

    it('announces a switch between follow and balance', () => {
        const alerts = feed(new CopilotWatcher(), [row(), row({ mode: 'balance', call: 'Odd' })]);
        expect(alerts[1][0]).toMatchObject({ kind: 'mode', tone: 'high' });
        expect(alerts[1][0].text).toBe('Even/Odd: market swinging back → **ODD**');
        expect(alerts[1][0].pick).toMatchObject({ contract: 'DIGITODD', word: 'ODD' });
    });

    it('spots a sharp share move in the 100 window', () => {
        const surge = flat();
        surge[3][7] = 18; // digit 7 in the 100 window: 10% → 18%
        const rows = [...Array.from({ length: 25 }, () => row()), row({}, surge)];
        const alerts = feed(new CopilotWatcher(), rows);
        expect(alerts[25].map(a => a.text)).toEqual(['Digit **7** rising fast (last 100 ticks: 10.0% → 18.0%)']);
    });

    it('warns when ready calls lose well below fair, once', () => {
        const rows = Array.from({ length: DRIFT_EVERY * 2 }, (_, i) => row({ level: 'ready' }, flat(), i % 3 === 0));
        const alerts = feed(new CopilotWatcher(), rows).flat();
        expect(forecastAccuracy(rows).evenodd.ready.actual).toBeLessThan(40);
        expect(alerts.filter(a => a.kind === 'drift')).toHaveLength(1);
        expect(alerts.find(a => a.kind === 'drift')).toMatchObject({ tone: 'warn' });
    });
});

describe('Copilot chat with Watch mode', () => {
    const snapshot = { symbol: 'R', symbol_name: 'Vol 10', records: [], report: null, stored_rows: 0 };
    const high: TWatchAlert = {
        kind: 'mode',
        tone: 'high',
        key: 'mode:evenodd',
        text: 'Even/Odd: following the leader → **EVEN**',
        epoch: 1,
    };
    const info: TWatchAlert = { kind: 'lead', tone: 'info', key: 'lead:evenodd', text: 'lead changed', epoch: 1 };

    beforeEach(() => {
        ask_mock.mockReset();
        localStorage.clear();
    });

    it('adds alerts, counts them as unread while closed, and clears the count on open', () => {
        ask_mock.mockResolvedValue({ ok: false, reason: 'unavailable' });
        const chat = new CopilotChat();
        expect(chat.get().watch_on).toBe(true);
        chat.pushAlerts([info, info], snapshot);
        expect(chat.get().messages.map(m => m.text)).toEqual(['lead changed', 'lead changed']);
        expect(chat.get().unread).toBe(2);
        expect(ask_mock).not.toHaveBeenCalled(); // info alerts never go to Gemini
        chat.setOpen(true);
        expect(chat.get().unread).toBe(0);
        chat.pushAlerts([info], snapshot);
        expect(chat.get().unread).toBe(0);
    });

    it('drops alerts when Watch is off and remembers the switch', () => {
        const chat = new CopilotChat();
        chat.setWatch(false);
        chat.pushAlerts([high], snapshot);
        expect(chat.get().messages).toEqual([]);
        expect(new CopilotChat().get().watch_on).toBe(false);
    });

    it('asks Gemini to comment on an important alert at most once a minute', async () => {
        let now = 1_000_000;
        ask_mock.mockResolvedValue({ ok: true, text: '* Small edge only', interaction_id: 'x' });
        const chat = new CopilotChat(() => now);
        chat.pushAlerts([info, high], snapshot);
        await Promise.resolve();
        expect(ask_mock).toHaveBeenCalledTimes(1);
        expect(ask_mock.mock.calls[0][0].question).toContain(
            'Watch alert on Vol 10: Even/Odd: following the leader → EVEN'
        );
        expect(ask_mock.mock.calls[0][0].previous_id).toBeNull();
        await new Promise(r => setTimeout(r, 0));
        expect(chat.get().messages.find(m => m.text.includes('EVEN'))?.comment).toBe('* Small edge only');

        now += COMMENT_EVERY_MS / 2;
        chat.pushAlerts([high], snapshot);
        expect(ask_mock).toHaveBeenCalledTimes(1);
        now += COMMENT_EVERY_MS;
        chat.pushAlerts([high], snapshot);
        expect(ask_mock).toHaveBeenCalledTimes(2);
    });

    it('stops asking Gemini once it says it is not set up, and answers questions locally', async () => {
        ask_mock.mockResolvedValue({ ok: false, reason: 'not_configured' });
        const chat = new CopilotChat();
        await chat.ask('how accurate?', snapshot);
        expect(chat.get().messages.map(m => m.role)).toEqual(['user', 'ai']);
        expect(chat.get().messages[1]).toMatchObject({ source: 'local' });
        expect(chat.get().messages[1].text).toContain('Forecast accuracy');
        chat.pushAlerts([high], snapshot);
        await chat.ask('again', snapshot);
        expect(ask_mock).toHaveBeenCalledTimes(1);
    });
});

describe('Copilot signal', () => {
    const pick = (patch: Partial<TBrainPick> = {}) =>
        ({
            group: 'evenodd',
            contract: 'DIGITODD',
            barrier: null,
            chance: 55.4,
            fair: 50,
            level: 'ready',
            forecast: { mode: 'follow' },
            ...patch,
        }) as TBrainPick;

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
    });
    afterEach(() => jest.useRealTimers());

    // A clock the test moves by hand; the signal's own 15-second timer runs on Jest's fake timers.
    let t = 0;
    const clock = () => t;
    const tickAt = (chat: CopilotChat, seconds: number, picks: TBrainPick[]) => {
        t = seconds * 1000;
        chat.observePicks(picks, 'R_10', 'Vol 10');
    };

    it('makes a pick a signal only once the AI has held it for 10 seconds', () => {
        const chat = new CopilotChat(clock);
        tickAt(chat, 0, [pick({ level: 'watch' })]);
        expect(chat.get().signal).toBeNull();
        expect(chat.get().checking).toMatchObject({ word: 'ODD', group: 'evenodd', since: 0, ends: CHECK_MS });

        // The AI changes its mind at 6 s: the check starts again.
        tickAt(chat, 6, [pick({ contract: 'DIGITEVEN', level: 'watch' })]);
        expect(chat.get().checking).toMatchObject({ word: 'EVEN', since: 6000 });
        tickAt(chat, 15, [pick({ contract: 'DIGITEVEN' })]);
        expect(chat.get().signal).toBeNull();

        // A pick it stops leaning to (wait) is dropped.
        tickAt(chat, 15.5, [pick({ contract: 'DIGITEVEN', level: 'wait' })]);
        expect(chat.get().checking).toBeNull();
        tickAt(chat, 16, [pick({ contract: 'DIGITEVEN' })]);
        tickAt(chat, 25.9, [pick({ contract: 'DIGITEVEN' })]);
        expect(chat.get().signal).toBeNull();
        tickAt(chat, 26, [pick({ contract: 'DIGITEVEN' })]);
        expect(chat.get().signal).toMatchObject({ word: 'EVEN', contract: 'DIGITEVEN', done: false });
        expect(chat.get().checking).toBeNull();
        const posted = chat.get().messages.at(-1);
        expect(posted?.text).toContain('Signal: **EVEN** · Even/Odd · 55.4%');
        expect(posted?.pick).toEqual({ contract: 'DIGITEVEN', barrier: null, word: 'EVEN' });
    });

    it('checks every contract and signals the first pick to hold, then holds the signal for 15 seconds', () => {
        const chat = new CopilotChat(clock);
        const odd = pick();
        const over = pick({ group: 'overunder', contract: 'DIGITOVER', barrier: 3, level: 'watch' });
        tickAt(chat, 0, [odd]);
        tickAt(chat, 4, [odd, over]);
        expect(chat.get().checking?.word).toBe('ODD'); // the longest held
        tickAt(chat, 10, [{ ...odd, contract: 'DIGITEVEN' }, over]);
        expect(chat.get().checking?.word).toBe('OVER 3');
        tickAt(chat, 14, [{ ...odd, contract: 'DIGITEVEN' }, over]);
        expect(chat.get().signal).toMatchObject({ word: 'OVER 3', group: 'overunder' });

        // Held: picks don't replace it or start a new check, and ticks are counted against it.
        tickAt(chat, 20, [odd]);
        expect(chat.get().signal?.word).toBe('OVER 3');
        expect(chat.get().checking).toBeNull();
        [4, 3, 9, 7].forEach(d => chat.tickSignal('R_10', d));
        chat.tickSignal('1HZ10V', 9); // another asset: ignored
        expect(chat.get().signal).toMatchObject({ ticks: 4, wins: 3 });

        jest.advanceTimersByTime(SIGNAL_MS - 1);
        expect(chat.get().signal?.done).toBe(false);
        jest.advanceTimersByTime(1);
        expect(chat.get().signal?.done).toBe(true);
        expect(chat.get().messages.at(-1)?.text).toBe('**OVER 3** ended: won 3 of 4 ticks');

        // Then the check starts afresh: nothing held during the signal counts.
        tickAt(chat, 30, [odd]);
        expect(chat.get().checking).toMatchObject({ word: 'ODD', since: 30000 });
    });

    it('drops the check when the asset changes or Watch is off, and gives no signal while off', () => {
        const chat = new CopilotChat(clock);
        tickAt(chat, 0, [pick()]);
        chat.endSignal('asset');
        expect(chat.get().checking).toBeNull();
        tickAt(chat, 5, [pick()]);
        expect(chat.get().checking?.since).toBe(5000);

        chat.setWatch(false);
        expect(chat.get().checking).toBeNull();
        tickAt(chat, 20, [pick()]);
        tickAt(chat, 40, [pick()]);
        expect(chat.get().signal).toBeNull();
        expect(chat.get().checking).toBeNull();
    });

    it('ends a running signal when the asset changes', () => {
        const chat = new CopilotChat(clock);
        tickAt(chat, 0, [pick()]);
        tickAt(chat, 10, [pick()]);
        chat.endSignal('asset');
        expect(chat.get().signal?.done).toBe(true);
        expect(chat.get().messages.at(-1)?.text).toBe('**ODD** ended (asset changed): no ticks came in');
    });
});
