// The Copilot's chat, kept outside the panel so it lives as long as the Agent page: Watch mode keeps
// adding alerts while the panel is closed, and the conversation is still there when it reopens.
// Components read it with useCopilotChat() (useSyncExternalStore).
//
// Signals: when the AI node calls a pick ready, the Copilot shows it as one plain word (EVEN, ODD,
// OVER 3, DIFFERS 7…) and holds it for SIGNAL_MS, whatever the node does in between, so there is
// time to act on it; it counts how the ticks went while it lasted. One signal at a time.
//
// Gemini is asked to comment on an alert only for important ones, at most once per COMMENT_EVERY_MS,
// and never while it is answering a question; everything else is local and free.

import React from 'react';
import { signalText, TDigitGroup } from '@/utils/agent/average-analysis';
import type { TDigitContract } from '@/utils/agent/even-odd-bot';
import { GROUP_NAME } from '@/utils/agent-db/analysis';
import { isWin, TBrainPick, TMode } from '@/utils/signal-brain/brain';
import { answerLocally, buildContext, intentOf, TCopilotSnapshot, TIntent } from './analyst';
import { askRemote } from './client';
import { speak, stopSpeaking } from './speech';
import { TAlertTone, TWatchAlert } from './watch';

export type TChatMessage = {
    id: number;
    role: 'user' | 'ai' | 'alert';
    text: string;
    source?: 'gemini' | 'local';
    is_streaming?: boolean;
    tone?: TAlertTone;
    /** For alerts: Gemini's short comment, when it was asked. */
    comment?: string;
    is_commenting?: boolean;
    epoch?: number;
};

export type TCopilotSignal = {
    id: number;
    symbol: string;
    symbol_name: string;
    group: TDigitGroup;
    contract: TDigitContract;
    barrier: number | null;
    /** The call in one plain word: "EVEN", "ODD", "OVER 3", "DIFFERS 7"… */
    word: string;
    chance: number;
    fair: number;
    mode: TMode;
    started: number;
    ends: number;
    /** Ticks since the signal started, and how many of them the call would have won. */
    ticks: number;
    wins: number;
    done: boolean;
};

export type TChatState = {
    /** The current signal, or the last one (done) until the next arrives. */
    signal: TCopilotSignal | null;
    messages: TChatMessage[];
    is_busy: boolean;
    is_open: boolean;
    watch_on: boolean;
    voice_on: boolean;
    /** Alerts since the panel was last open. */
    unread: number;
};

export const MAX_MESSAGES = 200;
export const COMMENT_EVERY_MS = 60_000;
export const SIGNAL_MS = 15_000;

export const signalWord = (p: Pick<TBrainPick, 'contract' | 'barrier'>) => signalText(p).toUpperCase();
const WATCH_KEY = 'agent_copilot_watch';

const readWatch = () => {
    try {
        return localStorage.getItem(WATCH_KEY) !== '0';
    } catch {
        return true;
    }
};

export class CopilotChat {
    private state: TChatState;
    private listeners = new Set<() => void>();
    private next_id = 1;
    private previous_id: string | null = null;
    private remote_off = false;
    private last_comment_at = -Infinity;
    private is_commenting = false;
    private abort: AbortController | null = null;
    private now: () => number;
    private signal_timer: ReturnType<typeof setTimeout> | null = null;

    constructor(now: () => number = Date.now) {
        this.now = now;
        this.state = {
            signal: null,
            messages: [],
            is_busy: false,
            is_open: false,
            watch_on: readWatch(),
            voice_on: false,
            unread: 0,
        };
    }

    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => {
            this.listeners.delete(fn);
        };
    };

    get = () => this.state;

    private set(patch: Partial<TChatState>) {
        this.state = { ...this.state, ...patch };
        this.listeners.forEach(fn => fn());
    }

    private add(messages: Omit<TChatMessage, 'id'>[]) {
        const added = messages.map(m => ({ ...m, id: this.next_id++ }));
        this.set({ messages: [...this.state.messages, ...added].slice(-MAX_MESSAGES) });
        return added.map(m => m.id);
    }

    private update(id: number, patch: Partial<TChatMessage>) {
        this.set({ messages: this.state.messages.map(m => (m.id === id ? { ...m, ...patch } : m)) });
    }

    setOpen(is_open: boolean) {
        this.set({ is_open, unread: is_open ? 0 : this.state.unread });
    }

    setWatch(watch_on: boolean) {
        try {
            localStorage.setItem(WATCH_KEY, watch_on ? '1' : '0');
        } catch {
            // Storage blocked: the switch still works for this visit.
        }
        this.set({ watch_on });
    }

    setVoice(voice_on: boolean) {
        if (!voice_on) stopSpeaking();
        this.set({ voice_on });
    }

    async ask(question: string, snapshot: TCopilotSnapshot, intent?: TIntent) {
        const q = question.trim();
        if (!q || this.state.is_busy) return;
        const [, ai_id] = this.add([
            { role: 'user', text: q },
            { role: 'ai', text: '', is_streaming: true },
        ]);
        this.set({ is_busy: true });
        const finish = (text: string, source: 'gemini' | 'local') => {
            this.update(ai_id, { text, source, is_streaming: false });
            this.set({ is_busy: false });
            if (this.state.voice_on) speak(text);
        };
        if (!this.remote_off) {
            this.abort = new AbortController();
            const result = await askRemote({
                question: q,
                context: buildContext(snapshot),
                previous_id: this.previous_id,
                onText: text => this.update(ai_id, { text }),
                signal: this.abort.signal,
            });
            if (result.ok) {
                this.previous_id = result.interaction_id;
                return finish(result.text, 'gemini');
            }
            if (result.reason === 'not_configured') this.remote_off = true;
        }
        finish(answerLocally(intent ?? intentOf(q) ?? 'summary', snapshot), 'local');
    }

    /** Called on every tick with Watch mode's alerts for that tick. */
    pushAlerts(alerts: TWatchAlert[], snapshot: TCopilotSnapshot) {
        if (!alerts.length || !this.state.watch_on) return;
        const ids = this.add(
            alerts.map(a => ({
                role: 'alert' as const,
                text: a.text,
                tone: a.tone,
                epoch: a.epoch,
            }))
        );
        if (!this.state.is_open) this.set({ unread: this.state.unread + alerts.length });
        if (this.state.voice_on) speak(alerts.map(a => a.text).join('. '));

        // One Gemini comment for the most important alert, now and then.
        const top = alerts.findIndex(a => a.tone === 'high');
        if (top < 0 || this.remote_off || this.state.is_busy || this.is_commenting) return;
        if (this.now() - this.last_comment_at < COMMENT_EVERY_MS) return;
        this.comment(ids[top], alerts[top], snapshot);
    }

    private async comment(id: number, alert: TWatchAlert, snapshot: TCopilotSnapshot) {
        this.is_commenting = true;
        this.last_comment_at = this.now();
        this.update(id, { is_commenting: true });
        const result = await askRemote({
            question:
                `Watch alert on ${snapshot.symbol_name}: ${alert.text.replace(/\*\*/g, '')}. ` +
                'In at most two short bullets, what does this mean for the next ticks? Use only the data given.',
            context: buildContext(snapshot),
            previous_id: null,
            onText: text => this.update(id, { comment: text }),
        });
        this.is_commenting = false;
        if (!result.ok && result.reason === 'not_configured') this.remote_off = true;
        this.update(id, { is_commenting: false, comment: result.ok ? result.text : undefined });
    }

    /** The signal still running, if any. */
    activeSignal() {
        const sig = this.state.signal;
        return sig && !sig.done ? sig : null;
    }

    /** Each new tick: count it against the running signal (before offering a new one). */
    tickSignal(symbol: string, digit: number) {
        const sig = this.activeSignal();
        if (!sig || sig.symbol !== symbol) return;
        this.set({ signal: { ...sig, ticks: sig.ticks + 1, wins: sig.wins + (isWin(sig, digit) ? 1 : 0) } });
    }

    /** Each new tick: the AI node's best pick. A ready one becomes the signal unless one is running. */
    offerSignal(pick: TBrainPick | null, symbol: string, symbol_name: string) {
        if (!this.state.watch_on || !pick || pick.level !== 'ready' || this.activeSignal()) return;
        const now = this.now();
        const sig: TCopilotSignal = {
            id: this.next_id++,
            symbol,
            symbol_name,
            group: pick.group,
            contract: pick.contract,
            barrier: pick.barrier,
            word: signalWord(pick),
            chance: pick.chance,
            fair: pick.fair,
            mode: pick.forecast.mode,
            started: now,
            ends: now + SIGNAL_MS,
            ticks: 0,
            wins: 0,
            done: false,
        };
        this.set({ signal: sig });
        this.add([
            {
                role: 'alert',
                tone: 'high',
                text: `Signal: **${sig.word}** · ${GROUP_NAME[sig.group]} · ${sig.chance.toFixed(1)}% (fair ${sig.fair.toFixed(0)}%) · ${SIGNAL_MS / 1000} s`,
            },
        ]);
        if (!this.state.is_open) this.set({ unread: this.state.unread + 1 });
        if (this.state.voice_on) speak(sig.word);
        if (this.signal_timer) clearTimeout(this.signal_timer);
        this.signal_timer = setTimeout(() => this.endSignal(), SIGNAL_MS);
    }

    /** Ends the running signal (its 15 s are up, or the asset changed) and posts how it went. */
    endSignal(reason: 'time' | 'asset' = 'time') {
        if (this.signal_timer) clearTimeout(this.signal_timer);
        this.signal_timer = null;
        const sig = this.activeSignal();
        if (!sig) return;
        this.set({ signal: { ...sig, done: true } });
        const result = sig.ticks ? `won ${sig.wins} of ${sig.ticks} ticks` : 'no ticks came in';
        this.add([
            {
                role: 'alert',
                tone: 'info',
                text: `**${sig.word}** ended${reason === 'asset' ? ' (asset changed)' : ''}: ${result}`,
            },
        ]);
    }

    clear() {
        this.abort?.abort();
        this.previous_id = null;
        this.set({ messages: [], is_busy: false, unread: 0 });
    }
}

// One chat for the page.
export const copilotChat = new CopilotChat();

export const useCopilotChat = (chat: CopilotChat = copilotChat) => React.useSyncExternalStore(chat.subscribe, chat.get);
