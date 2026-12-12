// The Copilot's chat, kept outside the panel so it lives as long as the Agent page: Watch mode keeps
// adding alerts while the panel is closed, and the conversation is still there when it reopens.
// Components read it with useCopilotChat() (useSyncExternalStore).
//
// Gemini is asked to comment on an alert only for important ones, at most once per COMMENT_EVERY_MS,
// and never while it is answering a question; everything else is local and free.

import React from 'react';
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

export type TChatState = {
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

    constructor(now: () => number = Date.now) {
        this.now = now;
        this.state = {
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
                text: `${snapshot.symbol_name} · ${a.text}`,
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

    clear() {
        this.abort?.abort();
        this.previous_id = null;
        this.set({ messages: [], is_busy: false, unread: 0 });
    }
}

// One chat for the page.
export const copilotChat = new CopilotChat();

export const useCopilotChat = (chat: CopilotChat = copilotChat) => React.useSyncExternalStore(chat.subscribe, chat.get);
