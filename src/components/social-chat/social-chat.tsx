import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { useStore } from '@/hooks/useStore';
import { isValidName, socialChat, TSocialChatState } from '@/utils/social-chat/chat-store';
import { MAX_NAME, MAX_TEXT, TChatMessage } from '@/utils/social-chat/types';
import { Localize, localize } from '@deriv-com/translations';
import './social-chat.scss';

export const useSocialChat = () => React.useSyncExternalStore(socialChat.subscribe, socialChat.get);

const timeOf = (ts: number) => {
    const d = new Date(ts);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString()
        ? time
        : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
};

const ChatIcon = () => (
    <svg viewBox='0 0 24 24' width='22' height='22' aria-hidden='true'>
        <path
            fill='currentColor'
            d='M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-4.4 3.5A1 1 0 0 1 3 20.7V5a2 2 0 0 1 1-2zm1 2v13.6L8.3 16H20V5H5zm3 4h8v2H8V9zm0-3h8v2H8V6zm0 6h5v2H8v-2z'
        />
    </svg>
);

const NameForm = ({ state }: { state: TSocialChatState }) => {
    const [name, setName] = React.useState(state.suggested_name);
    return (
        <form
            className='social-chat__join'
            onSubmit={e => {
                e.preventDefault();
                socialChat.setName(name);
            }}
        >
            <label htmlFor='social-chat-name'>
                <Localize i18n_default_text='Pick the name others will see' />
            </label>
            <input
                id='social-chat-name'
                value={name}
                maxLength={MAX_NAME}
                autoComplete='nickname'
                placeholder={localize('Your name')}
                onChange={e => setName(e.target.value)}
            />
            <button type='submit' className='social-chat__primary' disabled={!isValidName(name)}>
                <Localize i18n_default_text='Join the chat' />
            </button>
            <p className='social-chat__rules'>
                <Localize i18n_default_text='Be respectful. Never share passwords, API tokens or personal details. Ideas shared here are not financial advice.' />
            </p>
        </form>
    );
};

const Message = ({ message, own, first }: { message: TChatMessage; own: boolean; first: boolean }) => (
    <li className={classNames('social-chat__msg', { 'social-chat__msg--own': own })}>
        {first && (
            <span className='social-chat__meta'>
                <b>{own ? localize('You') : message.name}</b> · {timeOf(message.ts)}
            </span>
        )}
        <span className='social-chat__bubble'>
            {message.text}
            {own && (
                <button
                    type='button'
                    className='social-chat__delete'
                    aria-label={localize('Delete message')}
                    title={localize('Delete message')}
                    onClick={() => socialChat.remove(message.id)}
                >
                    ✕
                </button>
            )}
        </span>
    </li>
);

const Composer = ({ state }: { state: TSocialChatState }) => {
    const [text, setText] = React.useState('');
    const send = async () => {
        if (await socialChat.send(text)) setText('');
    };
    const left = MAX_TEXT - text.length;
    return (
        <form
            className='social-chat__composer'
            onSubmit={e => {
                e.preventDefault();
                send();
            }}
        >
            <textarea
                value={text}
                rows={1}
                maxLength={MAX_TEXT}
                placeholder={localize('Share an idea…')}
                aria-label={localize('Message')}
                disabled={state.status !== 'ready'}
                onChange={e => setText(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        send();
                    }
                }}
            />
            {left < 100 && <span className='social-chat__left'>{left}</span>}
            <button
                type='submit'
                className='social-chat__primary'
                disabled={state.status !== 'ready' || state.sending || !text.trim()}
            >
                <Localize i18n_default_text='Send' />
            </button>
        </form>
    );
};

const ChatPanel = ({ state }: { state: TSocialChatState }) => {
    const list_ref = React.useRef<HTMLUListElement>(null);
    const at_bottom = React.useRef(true);
    const count = state.messages.length;
    React.useEffect(() => {
        const list = list_ref.current;
        if (list && at_bottom.current) list.scrollTop = list.scrollHeight;
    }, [count, state.name]);
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && socialChat.closeChat();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    return (
        <section
            className='social-chat'
            role='dialog'
            aria-label={localize('Community chat')}
            data-testid='dt_social_chat'
        >
            <header className='social-chat__head'>
                <b className='social-chat__title'>
                    <Localize i18n_default_text='Community chat' />
                </b>
                {state.status === 'ready' && (
                    <span className='social-chat__online'>
                        <span className='social-chat__dot' aria-hidden='true' />
                        <Localize i18n_default_text='{{n}} online' values={{ n: state.online }} />
                    </span>
                )}
                <button
                    type='button'
                    className='social-chat__close'
                    aria-label={localize('Close')}
                    onClick={() => socialChat.closeChat()}
                >
                    ✕
                </button>
            </header>
            {state.error && (
                <p className='social-chat__error' role='alert'>
                    {state.error}
                    {state.status === 'error' && (
                        <button type='button' onClick={() => socialChat.retry()}>
                            <Localize i18n_default_text='Try again' />
                        </button>
                    )}
                </p>
            )}
            {!state.name ? (
                <NameForm state={state} />
            ) : (
                <>
                    <ul
                        className='social-chat__list'
                        ref={list_ref}
                        onScroll={e => {
                            const el = e.currentTarget;
                            at_bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                        }}
                    >
                        {state.status === 'connecting' && !count && (
                            <li className='social-chat__empty'>{localize('Connecting…')}</li>
                        )}
                        {state.status === 'ready' && !count && (
                            <li className='social-chat__empty'>{localize('No messages yet. Say hello!')}</li>
                        )}
                        {state.messages.map((m, i) => {
                            const prev = state.messages[i - 1];
                            const first = !prev || prev.uid !== m.uid || m.ts - prev.ts > 5 * 60 * 1000;
                            return <Message key={m.id} message={m} own={m.uid === state.uid} first={first} />;
                        })}
                    </ul>
                    <Composer state={state} />
                </>
            )}
        </section>
    );
};

type TSocialChatProps = {
    logged_in: boolean;
    /**
     * Phones: a bubble fixed above the Run bar, so it stays on screen when the header slides off the top.
     * Desktop: an icon in the header.
     */
    floating?: boolean;
};

/** The chat icon (logged-in users only) and the chat window it opens. */
const SocialChat = observer(({ logged_in, floating = false }: TSocialChatProps) => {
    const { client } = useStore() ?? {};
    const first_name = client?.account_settings?.first_name ?? '';
    const state = useSocialChat();
    React.useEffect(() => socialChat.setLoggedIn(logged_in, first_name), [logged_in, first_name]);
    if (!logged_in) return null;
    const button = (
        <button
            type='button'
            className={classNames('social-chat-button', {
                'social-chat-button--active': state.open,
                'social-chat-button--floating': floating,
            })}
            aria-label={
                state.unread
                    ? localize('Community chat: {{n}} new messages', { n: state.unread })
                    : localize('Community chat')
            }
            aria-expanded={state.open}
            data-testid='dt_social_chat_button'
            onClick={() => (state.open ? socialChat.closeChat() : socialChat.openChat())}
        >
            <ChatIcon />
            {state.unread > 0 && (
                <span className='social-chat-button__badge'>{state.unread > 99 ? '99+' : state.unread}</span>
            )}
        </button>
    );
    return (
        <>
            {floating ? !state.open && createPortal(button, document.body) : button}
            {state.open && createPortal(<ChatPanel state={state} />, document.body)}
        </>
    );
});

export default SocialChat;
