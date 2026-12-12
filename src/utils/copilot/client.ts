// Browser side of the AI Copilot: sends a question and the Agent's data summary to /api/copilot
// (server/copilot/ask.ts holds the Gemini key) and streams the answer back as it is written.

export type TAskResult =
    | { ok: true; text: string; interaction_id: string | null }
    | { ok: false; reason: 'not_configured' | 'rate_limited' | 'unavailable' | 'aborted' };

type TAskInput = {
    question: string;
    context: string;
    previous_id: string | null;
    onText?: (text_so_far: string) => void;
    signal?: AbortSignal;
};

// Reads Gemini's event stream: `interaction.created` carries the conversation id, `step.delta`
// carries pieces of text.
export const parseEvents = (
    chunk: string,
    state: { buffer: string; text: string; id: string | null; error?: boolean }
) => {
    state.buffer += chunk;
    const lines = state.buffer.split('\n');
    state.buffer = lines.pop() ?? '';
    lines.forEach(line => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        try {
            const ev = JSON.parse(data);
            if (ev.event_type === 'error' || ev.error) state.error = true;
            if (ev.event_type === 'interaction.created' && ev.interaction?.id) state.id = ev.interaction.id;
            if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && typeof ev.delta.text === 'string') {
                state.text += ev.delta.text;
            }
        } catch {
            // A partial or unknown event: skip it.
        }
    });
    return state;
};

export const askRemote = async ({ question, context, previous_id, onText, signal }: TAskInput): Promise<TAskResult> => {
    let response: Response;
    try {
        response = await fetch('/api/copilot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ question, context, previous_id: previous_id ?? undefined }),
            signal,
        });
    } catch {
        return { ok: false, reason: signal?.aborted ? 'aborted' : 'unavailable' };
    }
    if (!response.ok || !response.body || !(response.headers.get('Content-Type') ?? '').includes('event-stream')) {
        let error = '';
        try {
            error = (await response.json())?.error ?? '';
        } catch {
            // Not JSON, e.g. the site's index.html when the endpoint isn't deployed.
        }
        if (error === 'not_configured' || response.status === 404 || response.status === 405)
            return { ok: false, reason: 'not_configured' };
        return { ok: false, reason: response.status === 429 ? 'rate_limited' : 'unavailable' };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const state: { buffer: string; text: string; id: string | null; error?: boolean } = {
        buffer: '',
        text: '',
        id: null,
    };
    try {
        for (;;) {
            // eslint-disable-next-line no-await-in-loop
            const { done, value } = await reader.read();
            if (done) break;
            const before = state.text;
            parseEvents(decoder.decode(value, { stream: true }), state);
            if (state.text !== before) onText?.(state.text);
        }
        parseEvents('\n', state);
    } catch {
        if (signal?.aborted) return { ok: false, reason: 'aborted' };
        if (!state.text) return { ok: false, reason: 'unavailable' };
    }
    if (!state.text.trim() || (state.error && !state.text)) return { ok: false, reason: 'unavailable' };
    return { ok: true, text: state.text.trim(), interaction_id: state.id };
};
