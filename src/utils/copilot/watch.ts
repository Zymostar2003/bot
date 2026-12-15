// The Copilot's Watch mode: reads every new row of the tick database and raises an alert when
// something worth knowing happens. Runs locally on each tick (no outside calls); see chat-store
// for how alerts reach the chat and when Gemini is asked to comment on one.
//
// Signals themselves (EVEN, ODD, OVER 3…) come from the AI node's ready picks; see chat-store.
// Alerts, in plain words, per contract unless noted:
// - the leading side flips on Even/Odd or Over/Under (only once the new leader is as far ahead as the AI node's own minimum
//   edge for that contract, so a near-tie doesn't flap);
// - the AI node switches between follow and balance;
// - a digit's share moves sharply in the 100 or 300 window over the last SHIFT_SPAN ticks (any digit);
// - ready calls win well above or below their fair chance (checked every DRIFT_EVERY ticks).

import { CONTRACT_LABEL, MIN_EDGE, TDigitGroup } from '@/utils/agent/average-analysis';
import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import { forecastAccuracy, GROUP_NAME, GROUPS } from '@/utils/agent-db/analysis';
import { DB_WINDOWS, TTickRecord } from '@/utils/agent-db/record';

export type TAlertKind = 'lead' | 'mode' | 'shift' | 'drift';
export type TAlertTone = 'high' | 'info' | 'warn';
/** The trade an alert names (a lean or a swing), so it can be opened as a bot. */
export type TAlertPick = { contract: TDigitContract; barrier: number | null; word: string };
export type TWatchAlert = {
    kind: TAlertKind;
    tone: TAlertTone;
    key: string;
    text: string;
    epoch: number;
    pick?: TAlertPick;
};

const CONTRACT_OF_LABEL = Object.fromEntries(
    Object.entries(CONTRACT_LABEL).map(([contract, label]) => [label.toLowerCase(), contract as TDigitContract])
);

/** "Under 6" → DIGITUNDER 6, "Even" → DIGITEVEN; null for anything else (or a digit the contract can't take). */
export const parsePick = (label: string): TAlertPick | null => {
    const m = /^\s*([a-z]+)(?:\s+(\d))?\s*$/i.exec(label);
    const contract = m && CONTRACT_OF_LABEL[m[1].toLowerCase()];
    if (!m || !contract) return null;
    const needs_digit = !/DIGITEVEN|DIGITODD/.test(contract);
    const barrier = m[2] === undefined ? null : Number(m[2]);
    if (needs_digit !== (barrier !== null)) return null;
    if ((contract === 'DIGITOVER' && barrier === 9) || (contract === 'DIGITUNDER' && barrier === 0)) return null;
    return { contract, barrier, word: label.trim().toUpperCase() };
};

export const SHIFT_SPAN = 25;
/** Share move (pp) over SHIFT_SPAN ticks that counts as sharp, per window. */
export const SHIFT_LIMITS: { window: number; limit: number }[] = [
    { window: 100, limit: 7 },
    { window: 300, limit: 3.5 },
];
export const DRIFT_EVERY = 50;
export const DRIFT_MIN_CALLS = 30;
export const DRIFT_PP = 8;
/** Ticks before the same alert can fire again. */
export const COOLDOWN: Record<TAlertKind, number> = {
    lead: 100,
    mode: 50,
    shift: 30,
    drift: 0,
};
export const MAX_ALERTS_PER_TICK = 3;

const fmt = (n: number) => n.toFixed(1);
// "Over 3" → "Over": a move between barriers on the same side isn't a change of lead.
const sideOf = (lead = '') => lead.split(' ')[0];

export class CopilotWatcher {
    private lead: Partial<Record<TDigitGroup, string>> = {};
    private mode: Partial<Record<TDigitGroup, string>> = {};
    private drift: Partial<Record<TDigitGroup, 'up' | 'down' | null>> = {};
    private last_fired = new Map<string, number>();
    private ticks = 0;

    reset() {
        this.lead = {};
        this.mode = {};
        this.drift = {};
        this.last_fired.clear();
        this.ticks = 0;
    }

    /** `records` is newest first; records[0] is the tick that just came in. */
    check(records: TTickRecord[]): TWatchAlert[] {
        const cur = records[0];
        if (!cur) return [];
        this.ticks += 1;
        const out: TWatchAlert[] = [];
        const push = (kind: TAlertKind, tone: TAlertTone, key: string, text: string, pick?: TAlertPick | null) => {
            const last = this.last_fired.get(key);
            if (last !== undefined && this.ticks - last < COOLDOWN[kind]) return;
            this.last_fired.set(key, this.ticks);
            out.push({ kind, tone, key, text, epoch: cur.epoch, ...(pick ? { pick } : {}) });
        };

        GROUPS.forEach(g => {
            const row = cur.groups[g];
            if (!row) return;
            const name = GROUP_NAME[g];

            // First sight of a contract sets the baseline silently.
            // Matches/Differs' leader swaps between a hot digit (Matches) and a cold one (Differs) all
            // the time, so its lead isn't announced; its signals and mode alerts cover it.
            if (g === 'matchesdiffers') {
                // no lead alerts
            } else if (this.lead[g] === undefined) this.lead[g] = row.lead;
            else if (sideOf(row.lead) !== sideOf(this.lead[g]) && row.lead_edge >= MIN_EDGE[g]) {
                push(
                    'lead',
                    'info',
                    `lead:${g}`,
                    `${name} now leaning **${row.lead.toUpperCase()}**`,
                    parsePick(row.lead)
                );
                this.lead[g] = row.lead;
            }

            if (this.mode[g] === undefined) this.mode[g] = row.mode;
            else if (row.mode !== this.mode[g]) {
                push(
                    'mode',
                    'high',
                    `mode:${g}`,
                    row.mode === 'balance'
                        ? `${name}: market swinging back → **${row.call.toUpperCase()}**`
                        : `${name}: following the leader → **${row.call.toUpperCase()}**`,
                    parsePick(row.call)
                );
                this.mode[g] = row.mode;
            }
        });

        // Sharp share moves, any digit.
        const old = records[SHIFT_SPAN];
        if (old) {
            SHIFT_LIMITS.forEach(({ window, limit }) => {
                const w = DB_WINDOWS.indexOf(window as (typeof DB_WINDOWS)[number]);
                let best = -1;
                let move = 0;
                cur.shares[w]?.forEach((share, d) => {
                    const m = share - (old.shares[w]?.[d] ?? share);
                    if (Math.abs(m) > Math.abs(move)) {
                        move = m;
                        best = d;
                    }
                });
                if (best >= 0 && Math.abs(move) >= limit) {
                    push(
                        'shift',
                        'info',
                        `shift:${window}`,
                        `Digit **${best}** ${move > 0 ? 'rising' : 'falling'} fast (last ${window} ticks: ${fmt(old.shares[w][best])}% → ${fmt(cur.shares[w][best])}%)`
                    );
                }
            });
        }

        // How the ready calls are really doing (per tick they were ready).
        if (this.ticks % DRIFT_EVERY === 0) {
            const acc = forecastAccuracy(records.slice(0, 1000));
            GROUPS.forEach(g => {
                const r = acc[g].ready;
                const state =
                    r.n < DRIFT_MIN_CALLS
                        ? null
                        : r.actual >= r.fair + DRIFT_PP
                          ? 'up'
                          : r.actual <= r.fair - DRIFT_PP
                            ? 'down'
                            : null;
                if (state && state !== this.drift[g]) {
                    push(
                        'drift',
                        state === 'up' ? 'high' : 'warn',
                        `drift:${g}`,
                        state === 'up'
                            ? `${GROUP_NAME[g]} signals are winning: ${fmt(r.actual)}% vs ${fmt(r.fair)}% fair (${r.n} ticks)`
                            : `${GROUP_NAME[g]} signals are losing: ${fmt(r.actual)}% vs ${fmt(r.fair)}% fair (${r.n} ticks). Be careful`
                    );
                }
                if (r.n >= DRIFT_MIN_CALLS) this.drift[g] = state;
            });
        }

        // The most important first, a few at most.
        const rank: Record<TAlertTone, number> = { high: 0, warn: 1, info: 2 };
        return out.sort((a, b) => rank[a.tone] - rank[b.tone]).slice(0, MAX_ALERTS_PER_TICK);
    }
}
