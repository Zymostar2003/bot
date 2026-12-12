import React from 'react';
import classNames from 'classnames';
import {
    answerLocally,
    buildContext,
    intentOf,
    QUICK_ACTIONS,
    TCopilotSnapshot,
    TIntent,
} from '@/utils/copilot/analyst';
import { askRemote } from '@/utils/copilot/client';
import {
    LabelPairedCopyMdRegularIcon,
    LabelPairedMicrophoneMdRegularIcon,
    LabelPairedPaperPlaneTopMdRegularIcon,
    LabelPairedVolumeHighMdRegularIcon,
    LabelPairedVolumeXmarkMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';

// The Agent's AI Copilot: a chat that answers questions about the data the Agent records. With the
// Gemini model set up on the server it writes the answers; without it (or when it's down) the
// Copilot's own analyst answers from the database, so it always works.

type TMessage = { id: number; role: 'user' | 'ai'; text: string; source?: 'gemini' | 'local'; is_streaming?: boolean };

// Once the server says the model isn't set up, stop asking it for the rest of the visit.
let remote_off = false;

const speechOk = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
type TRecognition = {
    lang: string;
    interimResults: boolean;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onend: (() => void) | null;
    onerror: (() => void) | null;
    start: () => void;
    stop: () => void;
};
const recognitionClass = (): (new () => TRecognition) | null => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as Record<string, unknown>;
    return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as (new () => TRecognition) | null;
};

const plain = (text: string) => text.replace(/\*\*/g, '').replace(/^[*-]\s+/gm, '');

const speak = (text: string) => {
    if (!speechOk()) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(plain(text));
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
};

// Renders **bold** inside a line without HTML.
const Inline = ({ text }: { text: string }) => (
    <>
        {text
            .split(/(\*\*[^*]+\*\*)/g)
            .map((part, i) =>
                part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
                    <b key={i}>{part.slice(2, -2)}</b>
                ) : (
                    part
                )
            )}
    </>
);

// A small, safe Markdown: paragraphs, "* " / "- " bullets and **bold**.
export const Formatted = ({ text }: { text: string }) => {
    const blocks: React.ReactNode[] = [];
    let bullets: string[] = [];
    const flush = () => {
        if (!bullets.length) return;
        const items = bullets;
        blocks.push(
            <ul key={blocks.length}>
                {items.map((b, i) => (
                    <li key={i}>
                        <Inline text={b} />
                    </li>
                ))}
            </ul>
        );
        bullets = [];
    };
    text.split('\n').forEach(raw => {
        const line = raw.trim();
        const bullet = /^([*-]|\d+\.)\s+(.*)$/.exec(line);
        if (bullet) return void bullets.push(bullet[2]);
        flush();
        if (line) {
            blocks.push(
                <p key={blocks.length}>
                    <Inline text={line.replace(/^#+\s*/, '')} />
                </p>
            );
        }
    });
    flush();
    return <>{blocks}</>;
};

type TCopilotPanelProps = {
    getSnapshot: () => TCopilotSnapshot;
    onClose: () => void;
};

const CopilotPanel = ({ getSnapshot, onClose }: TCopilotPanelProps) => {
    const [messages, setMessages] = React.useState<TMessage[]>([]);
    const [input, setInput] = React.useState('');
    const [is_busy, setBusy] = React.useState(false);
    const [voice_on, setVoiceOn] = React.useState(false);
    const [is_listening, setListening] = React.useState(false);
    const [copied, setCopied] = React.useState<number | null>(null);
    const next_id = React.useRef(1);
    const previous_id = React.useRef<string | null>(null);
    const abort_ref = React.useRef<AbortController | null>(null);
    const recognition_ref = React.useRef<TRecognition | null>(null);
    const list_ref = React.useRef<HTMLDivElement>(null);
    const voice_ref = React.useRef(voice_on);
    voice_ref.current = voice_on;

    React.useEffect(
        () => () => {
            abort_ref.current?.abort();
            recognition_ref.current?.stop();
            if (speechOk()) window.speechSynthesis.cancel();
        },
        []
    );
    React.useEffect(() => {
        const el = list_ref.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [messages]);

    const update = (id: number, patch: Partial<TMessage>) =>
        setMessages(list => list.map(m => (m.id === id ? { ...m, ...patch } : m)));

    const ask = async (question: string, intent?: TIntent) => {
        const q = question.trim();
        if (!q || is_busy) return;
        setInput('');
        const user_id = next_id.current++;
        const ai_id = next_id.current++;
        setMessages(list => [
            ...list,
            { id: user_id, role: 'user', text: q },
            { id: ai_id, role: 'ai', text: '', is_streaming: true },
        ]);
        setBusy(true);
        const snapshot = getSnapshot();
        const finish = (text: string, source: 'gemini' | 'local') => {
            update(ai_id, { text, source, is_streaming: false });
            setBusy(false);
            if (voice_ref.current) speak(text);
        };

        if (!remote_off) {
            const controller = new AbortController();
            abort_ref.current = controller;
            const result = await askRemote({
                question: q,
                context: buildContext(snapshot),
                previous_id: previous_id.current,
                onText: text => update(ai_id, { text }),
                signal: controller.signal,
            });
            if (result.ok) {
                previous_id.current = result.interaction_id;
                return finish(result.text, 'gemini');
            }
            if (result.reason === 'aborted') return;
            if (result.reason === 'not_configured') remote_off = true;
        }
        finish(answerLocally(intent ?? intentOf(q) ?? 'summary', snapshot), 'local');
    };

    const listen = () => {
        const Recognition = recognitionClass();
        if (!Recognition) return;
        if (is_listening) return recognition_ref.current?.stop();
        const r = new Recognition();
        r.lang = 'en-US';
        r.interimResults = false;
        r.onresult = e => {
            const text = e.results[0]?.[0]?.transcript ?? '';
            if (text) ask(text);
        };
        r.onend = () => setListening(false);
        r.onerror = () => setListening(false);
        recognition_ref.current = r;
        setListening(true);
        r.start();
    };

    const copy = async (m: TMessage) => {
        try {
            await navigator.clipboard.writeText(plain(m.text));
            setCopied(m.id);
            setTimeout(() => setCopied(c => (c === m.id ? null : c)), 1500);
        } catch {
            // Clipboard blocked: nothing to do.
        }
    };

    return (
        <div
            className='agent-av agent-copilot'
            role='dialog'
            aria-label={localize('AI Copilot')}
            data-testid='dt_agent_copilot'
        >
            <div className='agent-av__head'>
                <span className='agent-av__live' aria-hidden='true' />
                <b className='agent-av__title'>
                    <Localize i18n_default_text='AI Copilot' />
                </b>
                <span className='agent-av__sub'>
                    <Localize i18n_default_text='Ask about this asset’s data' />
                </span>
                {speechOk() && (
                    <button
                        type='button'
                        className={classNames('agent-copilot__icon', { 'agent-copilot__icon--on': voice_on })}
                        aria-label={voice_on ? localize('Stop reading answers aloud') : localize('Read answers aloud')}
                        aria-pressed={voice_on}
                        onClick={() => {
                            if (voice_on) window.speechSynthesis.cancel();
                            setVoiceOn(v => !v);
                        }}
                    >
                        {voice_on ? <LabelPairedVolumeHighMdRegularIcon /> : <LabelPairedVolumeXmarkMdRegularIcon />}
                    </button>
                )}
                <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                    ✕
                </button>
            </div>

            <div className='agent-copilot__list' ref={list_ref} aria-live='polite'>
                {!messages.length && (
                    <p className='agent-av__note'>
                        <Localize i18n_default_text='I read every tick the Agent records: window shares and shifts, which side leads, and how its forecasts turned out. Pick a question or type your own.' />
                    </p>
                )}
                {messages.map(m => (
                    <div
                        key={m.id}
                        className={`agent-copilot__msg agent-copilot__msg--${m.role}`}
                        data-testid={`dt_copilot_msg_${m.role}`}
                    >
                        {m.role === 'user' ? (
                            m.text
                        ) : m.text ? (
                            <Formatted text={m.text} />
                        ) : (
                            <span className='agent-copilot__typing' aria-label={localize('Thinking')}>
                                <i />
                                <i />
                                <i />
                            </span>
                        )}
                        {m.role === 'ai' && !m.is_streaming && (
                            <span className='agent-copilot__tools'>
                                <small>
                                    {m.source === 'gemini' ? (
                                        <Localize i18n_default_text='Gemini' />
                                    ) : (
                                        <Localize i18n_default_text='From the Agent’s data' />
                                    )}
                                </small>
                                <button type='button' aria-label={localize('Copy')} onClick={() => copy(m)}>
                                    {copied === m.id ? '✓' : <LabelPairedCopyMdRegularIcon />}
                                </button>
                                {speechOk() && (
                                    <button
                                        type='button'
                                        aria-label={localize('Read aloud')}
                                        onClick={() => speak(m.text)}
                                    >
                                        <LabelPairedVolumeHighMdRegularIcon />
                                    </button>
                                )}
                            </span>
                        )}
                    </div>
                ))}
            </div>

            <div className='agent-copilot__quick'>
                {QUICK_ACTIONS.map(a => (
                    <button
                        key={a.intent}
                        type='button'
                        disabled={is_busy}
                        onClick={() => ask(a.question, a.intent)}
                        data-testid={`dt_copilot_quick_${a.intent}`}
                    >
                        {localize(a.label)}
                    </button>
                ))}
            </div>

            <form
                className='agent-copilot__form'
                onSubmit={e => {
                    e.preventDefault();
                    ask(input);
                }}
            >
                <input
                    className='agent-copilot__input'
                    value={input}
                    maxLength={2000}
                    placeholder={localize('Ask the Copilot…')}
                    aria-label={localize('Your question')}
                    onChange={e => setInput(e.target.value)}
                />
                {recognitionClass() && (
                    <button
                        type='button'
                        className={classNames('agent-copilot__icon', { 'agent-copilot__icon--on': is_listening })}
                        aria-label={is_listening ? localize('Stop listening') : localize('Ask by voice')}
                        aria-pressed={is_listening}
                        onClick={listen}
                    >
                        <LabelPairedMicrophoneMdRegularIcon />
                    </button>
                )}
                <button
                    type='submit'
                    className='agent-copilot__send'
                    disabled={is_busy || !input.trim()}
                    aria-label={localize('Send')}
                >
                    <LabelPairedPaperPlaneTopMdRegularIcon />
                </button>
            </form>
        </div>
    );
};

export default CopilotPanel;
