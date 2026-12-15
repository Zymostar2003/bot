import React from 'react';
import classNames from 'classnames';
import { GROUP_NAME } from '@/utils/agent-db/analysis';
import { QUICK_ACTIONS, TCopilotSnapshot } from '@/utils/copilot/analyst';
import {
    CHECK_MS,
    copilotChat,
    SIGNAL_MS,
    TChatMessage,
    TCopilotCheck,
    TCopilotSignal,
    useCopilotChat,
} from '@/utils/copilot/chat-store';
import { plainText, recognitionClass, speak, speechOk, TRecognition } from '@/utils/copilot/speech';
import {
    LabelPairedCopyMdRegularIcon,
    LabelPairedMicrophoneMdRegularIcon,
    LabelPairedPaperPlaneTopMdRegularIcon,
    LabelPairedVolumeHighMdRegularIcon,
    LabelPairedVolumeXmarkMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize, localize } from '@deriv-com/translations';

// The Agent's AI Copilot: a chat that answers questions about the data the Agent records, and in
// Watch mode posts alerts as things happen (utils/copilot/watch.ts). With the Gemini model set up
// on the server it writes the answers; without it the Copilot's own analyst answers from the
// database, so it always works. The chat itself lives in utils/copilot/chat-store.ts, so it keeps
// going while this panel is closed.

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
    /** Opens the bot set to a trade (the signal, or a lean an alert names), as the AI node's "Open bot" does. */
    onOpenBot: (pick: Pick<TCopilotSignal, 'contract' | 'barrier'>) => void;
    can_trade: boolean;
    is_loading: boolean;
};

const toneOfWord = (word: string) => (word === 'EVEN' ? 'even' : word === 'ODD' ? 'odd' : 'ai');

// The signal in one word, held for SIGNAL_MS with a countdown, and a button to set the bot up. Before it, the pick
// being checked (it must stay the same for CHECK_MS) with its own countdown.
const SignalCard = ({
    signal,
    checking,
    watch_on,
    can_trade,
    is_loading,
    onOpenBot,
}: {
    signal: TCopilotSignal | null;
    checking: TCopilotCheck | null;
    watch_on: boolean;
    can_trade: boolean;
    is_loading: boolean;
    onOpenBot: (pick: Pick<TCopilotSignal, 'contract' | 'barrier'>) => void;
}) => {
    // The timer only re-renders the card; the time is read fresh, since it stops between signals and
    // its last value would make a new signal look longer than 15 seconds.
    const [, setNow] = React.useState(0);
    const is_live = !!signal && !signal.done;
    const is_checking = !is_live && !!checking;
    React.useEffect(() => {
        if (!is_live && !is_checking) return;
        const timer = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(timer);
    }, [is_live, is_checking]);

    if (is_checking && checking) {
        const now = Date.now();
        const left = Math.max(0, Math.ceil((checking.ends - now) / 1000));
        const share = Math.max(0, Math.min(1, (now - checking.since) / CHECK_MS));
        return (
            <div
                className='agent-copilot__signal agent-copilot__signal--checking'
                data-testid='dt_copilot_signal'
                aria-live='polite'
            >
                <b className='agent-copilot__signal-word' data-testid='dt_copilot_signal_word'>
                    {checking.word}
                </b>
                <span className='agent-copilot__signal-info'>
                    {GROUP_NAME[checking.group]} ·{' '}
                    <small>
                        <Localize
                            i18n_default_text='Checking the AI’s pick… signal in {{left}} s if it holds'
                            values={{ left }}
                        />
                    </small>
                </span>
                <i
                    className='agent-copilot__signal-time agent-copilot__signal-time--fill'
                    style={{ transform: `scaleX(${share})` }}
                    aria-hidden='true'
                />
            </div>
        );
    }

    if (!signal) {
        return (
            <div className='agent-copilot__signal agent-copilot__signal--idle' data-testid='dt_copilot_signal'>
                {watch_on ? (
                    <Localize i18n_default_text='Waiting for the AI to lean… A pick that holds for 10 seconds shows here as a signal for 15 seconds.' />
                ) : (
                    <Localize i18n_default_text='Turn on Watch to get signals.' />
                )}
            </div>
        );
    }
    const now = Date.now();
    const left = Math.max(0, Math.ceil((signal.ends - now) / 1000));
    const share = Math.max(0, Math.min(1, (signal.ends - now) / SIGNAL_MS));
    return (
        <div
            className={classNames('agent-copilot__signal', `agent-copilot__signal--${toneOfWord(signal.word)}`, {
                'agent-copilot__signal--done': signal.done,
            })}
            data-testid='dt_copilot_signal'
        >
            <b className='agent-copilot__signal-word' data-testid='dt_copilot_signal_word'>
                {signal.word}
            </b>
            <span className='agent-copilot__signal-info'>
                {GROUP_NAME[signal.group]} · {signal.chance.toFixed(1)}%{' '}
                <small>
                    <Localize i18n_default_text='(fair {{fair}}%)' values={{ fair: signal.fair.toFixed(0) }} />
                </small>
                {' · '}
                <small>
                    {signal.done ? (
                        <Localize
                            i18n_default_text='Ended · won {{wins}} of {{ticks}} ticks · waiting for the next signal'
                            values={{ wins: signal.wins, ticks: signal.ticks }}
                        />
                    ) : (
                        <Localize
                            i18n_default_text='{{left}} s left · {{wins}}/{{ticks}} ticks won so far'
                            values={{ left, wins: signal.wins, ticks: signal.ticks }}
                        />
                    )}
                </small>
            </span>
            <button
                type='button'
                className='agent-copilot__signal-bot'
                disabled={signal.done || !can_trade || is_loading}
                title={
                    signal.done
                        ? localize('This signal’s 15 seconds are up. Wait for the next signal.')
                        : can_trade
                          ? localize('Open the bot set to {{word}} on {{asset}}', {
                                word: signal.word,
                                asset: signal.symbol_name,
                            })
                          : localize('Deriv offers no digit contracts on this market.')
                }
                onClick={() => onOpenBot(signal)}
                data-testid='dt_copilot_signal_bot'
            >
                {is_loading ? (
                    <Localize i18n_default_text='Opening…' />
                ) : signal.done ? (
                    <Localize i18n_default_text='Ended' />
                ) : (
                    <Localize i18n_default_text='Set up bot' />
                )}
            </button>
            {!signal.done && (
                <i
                    className='agent-copilot__signal-time'
                    style={{ transform: `scaleX(${share})` }}
                    aria-hidden='true'
                />
            )}
        </div>
    );
};

const CopilotPanel = ({ getSnapshot, onClose, onOpenBot, can_trade, is_loading }: TCopilotPanelProps) => {
    const { messages, is_busy, voice_on, watch_on, signal, checking } = useCopilotChat();
    const [input, setInput] = React.useState('');
    const [is_listening, setListening] = React.useState(false);
    const [copied, setCopied] = React.useState<number | null>(null);
    const recognition_ref = React.useRef<TRecognition | null>(null);
    const list_ref = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        copilotChat.setOpen(true);
        return () => {
            copilotChat.setOpen(false);
            recognition_ref.current?.stop();
        };
    }, []);
    React.useEffect(() => {
        const el = list_ref.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [messages]);

    const ask = (question: string, intent?: (typeof QUICK_ACTIONS)[number]['intent']) => {
        if (!question.trim() || is_busy) return;
        setInput('');
        copilotChat.ask(question, getSnapshot(), intent);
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

    const copy = async (m: TChatMessage) => {
        try {
            await navigator.clipboard.writeText(plainText(m.text + (m.comment ? `\n${m.comment}` : '')));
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
                <button
                    type='button'
                    className={classNames('agent-copilot__watch', { 'agent-copilot__watch--on': watch_on })}
                    aria-pressed={watch_on}
                    title={
                        watch_on
                            ? localize('Watching every tick: alerts appear here. Tap to stop.')
                            : localize('Tap to watch every tick and get alerts')
                    }
                    onClick={() => copilotChat.setWatch(!watch_on)}
                    data-testid='dt_copilot_watch'
                >
                    <i aria-hidden='true' />
                    {watch_on ? <Localize i18n_default_text='Watching' /> : <Localize i18n_default_text='Watch' />}
                </button>
                {speechOk() && (
                    <button
                        type='button'
                        className={classNames('agent-copilot__icon', { 'agent-copilot__icon--on': voice_on })}
                        aria-label={voice_on ? localize('Stop reading answers aloud') : localize('Read answers aloud')}
                        aria-pressed={voice_on}
                        onClick={() => copilotChat.setVoice(!voice_on)}
                    >
                        {voice_on ? <LabelPairedVolumeHighMdRegularIcon /> : <LabelPairedVolumeXmarkMdRegularIcon />}
                    </button>
                )}
                <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                    ✕
                </button>
            </div>

            <SignalCard
                signal={signal}
                checking={checking}
                watch_on={watch_on}
                can_trade={can_trade}
                is_loading={is_loading}
                onOpenBot={onOpenBot}
            />

            <div className='agent-copilot__list' ref={list_ref} aria-live='polite'>
                {!messages.length && (
                    <p className='agent-av__note'>
                        <Localize i18n_default_text='I read every tick the Agent records: window shares and shifts, which side leads, and how its forecasts turned out. Pick a question or type your own.' />{' '}
                        {watch_on ? (
                            <Localize i18n_default_text='Watch is on: I’ll post an alert here when something changes.' />
                        ) : (
                            <Localize i18n_default_text='Turn on Watch to get alerts as things change.' />
                        )}
                    </p>
                )}
                {messages.map(m => (
                    <div
                        key={m.id}
                        className={classNames(`agent-copilot__msg agent-copilot__msg--${m.role}`, {
                            [`agent-copilot__msg--${m.tone}`]: m.tone,
                        })}
                        data-testid={`dt_copilot_msg_${m.role}`}
                    >
                        {m.role === 'alert' && (
                            <span className='agent-copilot__alert-head'>
                                <Localize i18n_default_text='Watch' />
                                {m.epoch ? ` · ${new Date(m.epoch * 1000).toISOString().slice(11, 19)}` : ''}
                            </span>
                        )}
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
                        {m.role === 'alert' && m.pick && (
                            <button
                                type='button'
                                className='agent-copilot__alert-bot'
                                disabled={!can_trade || is_loading}
                                title={
                                    can_trade
                                        ? localize('Open the bot set to {{word}}', { word: m.pick.word })
                                        : localize('Deriv offers no digit contracts on this market.')
                                }
                                onClick={() => m.pick && onOpenBot(m.pick)}
                                data-testid='dt_copilot_alert_bot'
                            >
                                {is_loading ? (
                                    <Localize i18n_default_text='Opening…' />
                                ) : (
                                    <Localize
                                        i18n_default_text='Trade {{word}} → set up bot'
                                        values={{ word: m.pick.word }}
                                    />
                                )}
                            </button>
                        )}
                        {m.role === 'alert' && (m.comment || m.is_commenting) && (
                            <div className='agent-copilot__comment' data-testid='dt_copilot_alert_comment'>
                                {m.comment ? (
                                    <Formatted text={m.comment} />
                                ) : (
                                    <span className='agent-copilot__typing' aria-label={localize('Thinking')}>
                                        <i />
                                        <i />
                                        <i />
                                    </span>
                                )}
                            </div>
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
