import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { getMarketNamesMap } from '@/components/shared/utils/constants/contract';
import { transaction_elements } from '@/constants/transactions';
import { useStore } from '@/hooks/useStore';
import {
    avatarColor,
    canEdit,
    initials,
    isValidName,
    refusedSavedName,
    socialChat,
    TSocialChatState,
} from '@/utils/social-chat/chat-store';
import {
    marketName,
    mentionQuery,
    mentions,
    parseCard,
    POLL_PREFIX,
    roomMood,
    roomNames,
    searchMessages,
    sessionText,
    TCard,
    tokenize,
    topChatter,
    tradesText,
    tradeText,
    tradeType,
    TTradeLike,
} from '@/utils/social-chat/features';
import {
    AVATAR_COLORS,
    hasLink,
    MAX_BIO,
    MAX_MARKET,
    MAX_NAME,
    MAX_TEXT,
    REACTIONS,
    TChatMessage,
    TChatProfile,
} from '@/utils/social-chat/types';
import { Localize, localize } from '@deriv-com/translations';
import { useChatBubbleDock, useIsChatBubbleHidden } from './chat-bubble-place';
import {
    ArrowDownIcon,
    BellIcon,
    BellOffIcon,
    ChartIcon,
    CheckIcon,
    ClockIcon,
    CloseIcon,
    CopyIcon,
    EditIcon,
    FallIcon,
    FlameIcon,
    PlusIcon,
    PollIcon,
    ReceiptIcon,
    ReplyIcon,
    RiseIcon,
    SearchIcon,
    TrashIcon,
    TrophyIcon,
} from './icons';
import './social-chat.scss';

const useSocialChat = () => React.useSyncExternalStore(socialChat.subscribe, socialChat.get);

const DAY_MS = 24 * 60 * 60 * 1000;
/** Swipe a message this far right (px) to reply; it moves at most SWIPE_MAX. */
const SWIPE_REPLY = 56;
const SWIPE_MAX = 80;
/** Hold a message this long (ms) to open its menu; moving the finger more than HOLD_SLOP px cancels. */
const HOLD_MS = 450;
const HOLD_SLOP = 10;
const COPIED_MS = 1500;
let market_names: Record<string, string> | null = null;
/** Market names by symbol (R_75 → Volatility 75 Index), made once. */
const marketNames = () => {
    market_names = market_names ?? (getMarketNamesMap() as Record<string, string>);
    return market_names;
};
/** The trade picker lists at most this many recent trades. */
const MAX_PICK = 30;
const TIP_KEY = 'social_chat_tip_seen';

const timeOf = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const dayOf = (ts: number) => {
    const day = new Date(ts).toDateString();
    if (day === new Date().toDateString()) return localize('Today');
    if (day === new Date(Date.now() - DAY_MS).toDateString()) return localize('Yesterday');
    return new Date(ts).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

const typingText = (names: string[]) => {
    if (names.length === 1) return localize('{{name}} is typing…', { name: names[0] });
    if (names.length === 2) return localize('{{a}} and {{b}} are typing…', { a: names[0], b: names[1] });
    return localize('{{n}} people are typing…', { n: names.length });
};

const MARKETS = [
    'Volatility 10',
    'Volatility 25',
    'Volatility 50',
    'Volatility 75',
    'Volatility 100',
    'Volatility 10 (1s)',
    'Volatility 100 (1s)',
    'Boom 1000',
    'Crash 1000',
    'Jump 50',
    'Step Index',
];

const ChatIcon = () => (
    <svg viewBox='0 0 24 24' width='22' height='22' aria-hidden='true'>
        <path
            fill='currentColor'
            d='M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-4.4 3.5A1 1 0 0 1 3 20.7V5a2 2 0 0 1 1-2zm1 2v13.6L8.3 16H20V5H5zm3 4h8v2H8V9zm0-3h8v2H8V6zm0 6h5v2H8v-2z'
        />
    </svg>
);

type TAvatarProps = { uid: string; name: string; color?: number; online?: boolean; large?: boolean };

const Avatar = ({ uid, name, color, online, large }: TAvatarProps) => (
    <span
        className={classNames('social-chat__avatar', { 'social-chat__avatar--large': large })}
        style={{ background: avatarColor(uid, color) }}
        aria-hidden='true'
    >
        {initials(name)}
        {online && <span className='social-chat__avatar-dot' />}
    </span>
);

const NameForm = ({ state }: { state: TSocialChatState }) => {
    const [name, setName] = React.useState(state.suggested_name);
    const refused = React.useMemo(refusedSavedName, []);
    return (
        <form
            className='social-chat__join'
            onSubmit={e => {
                e.preventDefault();
                socialChat.setName(name);
            }}
        >
            {refused && (
                <p className='social-chat__notice'>
                    {localize(
                        'Your chat name "{{name}}" looks like a web address, so the chat refuses it. Please pick another name.',
                        { name: refused }
                    )}
                </p>
            )}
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
            {hasLink(name) && (
                <span className='social-chat__hint' role='alert'>
                    {localize("Names can't look like a web address (like site.co.ke).")}
                </span>
            )}
            <button type='submit' className='social-chat__primary' disabled={!isValidName(name)}>
                <Localize i18n_default_text='Join the chat' />
            </button>
            <p className='social-chat__rules'>
                <Localize i18n_default_text="Be respectful. Links aren't allowed. Never share passwords, API tokens or personal details. Ideas shared here are not financial advice." />
            </p>
        </form>
    );
};

type TMode = { kind: 'reply' | 'edit'; message: TChatMessage } | { kind: 'poll' } | null;

type TRichTextProps = { text: string; names: string[]; me: string; onTag: (tag: string) => void };

/** Message text with @mentions highlighted and #tags that filter the chat. */
const RichText = ({ text, names, me, onTag }: TRichTextProps) => (
    <span className='social-chat__text'>
        {tokenize(text, me ? [...names, me] : names, me).map((t, i) => {
            if (t.type === 'mention') {
                return (
                    <b key={i} className={classNames('social-chat__mention', { 'social-chat__mention--me': t.me })}>
                        {t.value}
                    </b>
                );
            }
            if (t.type === 'tag') {
                return (
                    <button
                        key={i}
                        type='button'
                        className='social-chat__tag'
                        aria-label={localize('Show messages with {{tag}}', { tag: t.value })}
                        onClick={e => {
                            e.stopPropagation();
                            onTag(t.value);
                        }}
                    >
                        {t.value}
                    </button>
                );
            }
            return <React.Fragment key={i}>{t.value}</React.Fragment>;
        })}
    </span>
);

type TCardProps = { card: TCard; message: TChatMessage; state: TSocialChatState };

/** Shared trades as receipts, session results and Rise/Fall polls, drawn as cards. */
const Card = ({ card, message, state }: TCardProps) => {
    if (card.kind === 'trade') {
        const rows: [string, string | undefined][] = [
            [localize('Stake'), card.stake && `${card.stake} ${card.currency}`],
            [localize('Payout'), card.payout && `${card.payout} ${card.currency}`],
            [localize('Ticks'), card.ticks],
            [localize('Entry spot'), card.entry],
            [localize('Exit spot'), card.exit],
            [localize('Time'), card.time],
            [localize('Reference'), card.ref],
        ];
        const shown = rows.filter(([, value]) => value);
        return (
            <span
                className={classNames(
                    'social-chat__card',
                    card.won ? 'social-chat__card--won' : 'social-chat__card--lost'
                )}
            >
                <span className='social-chat__card-head'>
                    <span className='social-chat__card-badge'>
                        {card.won ? <TrophyIcon size={14} /> : <FallIcon size={14} />}
                        {card.won ? localize('Won') : localize('Lost')}
                    </span>
                    <ReceiptIcon size={16} className='social-chat__card-mark' />
                </span>
                <b className='social-chat__card-amount'>
                    {card.amount} {card.currency}
                </b>
                {card.market && (
                    <span className='social-chat__card-note'>
                        {card.market}
                        {card.detail ? ` · ${card.detail}` : ''}
                    </span>
                )}
                {shown.length > 0 && (
                    <span className='social-chat__receipt'>
                        {shown.map(([label, value]) => (
                            <span key={label} className='social-chat__receipt-row'>
                                <span>{label}</span>
                                <b>{value}</b>
                            </span>
                        ))}
                    </span>
                )}
            </span>
        );
    }
    if (card.kind === 'trades') {
        const names = marketNames();
        const loss = card.profit.startsWith('-');
        const rate = card.count ? Math.round((card.won / card.count) * 100) : 0;
        return (
            <span className='social-chat__card social-chat__card--session'>
                <span className='social-chat__card-head'>
                    <span className='social-chat__card-badge'>
                        <ReceiptIcon size={14} />
                        {localize('{{n}} trades', { n: card.count })}
                    </span>
                    <span className='social-chat__card-note'>
                        {localize('{{won}} won · {{lost}} lost', { won: card.won, lost: card.lost })}
                    </span>
                </span>
                <b className={classNames('social-chat__card-amount', { 'social-chat__card-amount--loss': loss })}>
                    {card.profit} {card.currency}
                </b>
                <span className='social-chat__meter' aria-hidden='true'>
                    <i style={{ width: `${rate}%` }} />
                </span>
                <span className='social-chat__trade-list'>
                    {card.rows.map((row, i) => {
                        const lost = row.profit.startsWith('-');
                        return (
                            <span key={`${row.ref ?? ''}-${i}`} className='social-chat__trade-row'>
                                <span
                                    className={classNames('social-chat__trade-icon', 'social-chat__trade-icon--small', {
                                        'social-chat__trade-icon--loss': lost,
                                    })}
                                >
                                    {lost ? <FallIcon size={12} /> : <RiseIcon size={12} />}
                                </span>
                                <span className='social-chat__trade-name'>
                                    <b>{names[row.market.toUpperCase()] ?? row.market}</b>
                                    <span>{[row.type, row.ref && `#${row.ref}`].filter(Boolean).join(' · ')}</span>
                                </span>
                                <b
                                    className={classNames('social-chat__trade-profit', {
                                        'social-chat__trade-profit--loss': lost,
                                    })}
                                >
                                    {row.profit}
                                </b>
                            </span>
                        );
                    })}
                </span>
                {card.rows.length < card.count && (
                    <span className='social-chat__card-note'>
                        {localize('Latest {{n}} of {{total}} shown; the totals count them all.', {
                            n: card.rows.length,
                            total: card.count,
                        })}
                    </span>
                )}
            </span>
        );
    }
    if (card.kind === 'session') {
        const loss = card.profit.startsWith('-');
        return (
            <span className='social-chat__card social-chat__card--session'>
                <span className='social-chat__card-head'>
                    <span className='social-chat__card-badge'>
                        <ChartIcon size={14} />
                        {localize('Session results')}
                    </span>
                </span>
                <b className={classNames('social-chat__card-amount', { 'social-chat__card-amount--loss': loss })}>
                    {card.profit} {card.currency}
                </b>
                <span className='social-chat__meter' aria-hidden='true'>
                    <i style={{ width: `${card.rate}%` }} />
                </span>
                <span className='social-chat__card-note'>
                    {localize('{{trades}} trades · {{won}} won · {{lost}} lost · {{rate}}% win rate', {
                        trades: card.trades,
                        won: card.won,
                        lost: card.lost,
                        rate: card.rate,
                    })}
                </span>
            </span>
        );
    }
    const votes = state.reactions[message.id] ?? {};
    const up = votes.up?.length ?? 0;
    const down = votes.down?.length ?? 0;
    const total = up + down;
    const up_pct = total ? Math.round((up / total) * 100) : 50;
    return (
        <span className='social-chat__card social-chat__card--poll'>
            <span className='social-chat__card-head'>
                <span className='social-chat__card-badge'>
                    <PollIcon size={14} />
                    {localize('Poll')}
                </span>
            </span>
            <b className='social-chat__poll-question'>{card.question}</b>
            <span className='social-chat__votes'>
                {(['up', 'down'] as const).map(kind => {
                    const mine = (votes[kind] ?? []).includes(state.uid);
                    const count = kind === 'up' ? up : down;
                    return (
                        <button
                            key={kind}
                            type='button'
                            className={classNames('social-chat__vote', `social-chat__vote--${kind}`, {
                                'social-chat__vote--mine': mine,
                            })}
                            aria-pressed={mine}
                            aria-label={
                                kind === 'up'
                                    ? localize('Vote Rise ({{n}})', { n: count })
                                    : localize('Vote Fall ({{n}})', { n: count })
                            }
                            disabled={state.status !== 'ready'}
                            onClick={e => {
                                e.stopPropagation();
                                socialChat.vote(message.id, kind);
                            }}
                        >
                            {kind === 'up' ? <RiseIcon size={16} /> : <FallIcon size={16} />}
                            {kind === 'up' ? localize('Rise') : localize('Fall')}
                            <b>{count}</b>
                        </button>
                    );
                })}
            </span>
            <span
                className={classNames('social-chat__split', { 'social-chat__split--empty': !total })}
                aria-hidden='true'
            >
                <i style={{ width: `${up_pct}%` }} />
            </span>
            <span className='social-chat__card-note'>
                {total
                    ? localize('{{n}} votes · {{pct}}% say Rise', { n: total, pct: up_pct })
                    : localize('No votes yet. Tap Rise or Fall.')}
            </span>
        </span>
    );
};

type TMessageProps = {
    message: TChatMessage;
    state: TSocialChatState;
    first: boolean;
    /** The message the action menu is open for. */
    active: boolean;
    onMenu: (id: string) => void;
    onMode: (mode: TMode) => void;
    onProfile: (uid: string, name: string, color?: number) => void;
    /** Names in the room, for @mentions. */
    names: string[];
    /** The most active poster today (🔥). */
    top: boolean;
    onTag: (tag: string) => void;
};

const Message = ({ message, state, first, active, onMenu, onMode, onProfile, names, top, onTag }: TMessageProps) => {
    const own = message.uid === state.uid;
    const reactions = state.reactions[message.id] ?? {};
    const card = parseCard(message.text);
    // A poll's 📈 / 📉 are its votes, shown in the card.
    const given = REACTIONS.filter(
        r => reactions[r.key]?.length && !(card?.kind === 'poll' && (r.key === 'up' || r.key === 'down'))
    );
    const mentioned = !own && mentions(message.text, state.name);
    const color = avatarColor(message.uid, message.color);
    // Hold a message to open its menu (phones); swipe it right to reply.
    const touch = React.useRef<{ x: number; y: number; dx: number } | null>(null);
    const hold = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    /** A hold opened the menu: the click the finger makes when it lifts is ignored. */
    const held = React.useRef(false);
    const [shift, setShift] = React.useState(0);
    const stopHold = () => {
        if (hold.current) clearTimeout(hold.current);
        hold.current = null;
    };
    React.useEffect(() => stopHold, []);
    const openMenu = () => {
        stopHold();
        held.current = true;
        touch.current = null;
        setShift(0);
        try {
            navigator.vibrate?.(15);
        } catch {
            // some browsers refuse vibration; the menu opens anyway
        }
        onMenu(message.id);
    };
    const gestures = {
        onTouchStart: (e: React.TouchEvent) => {
            held.current = false;
            touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0 };
            stopHold();
            hold.current = setTimeout(openMenu, HOLD_MS);
        },
        onTouchMove: (e: React.TouchEvent) => {
            const t = touch.current;
            if (!t) return;
            const dx = e.touches[0].clientX - t.x;
            const dy = e.touches[0].clientY - t.y;
            if (Math.abs(dx) > HOLD_SLOP || Math.abs(dy) > HOLD_SLOP) stopHold();
            // A mostly sideways move to the right; scrolling up and down is left alone.
            if (Math.abs(dy) > Math.abs(dx) && !t.dx) {
                if (Math.abs(dy) > HOLD_SLOP) touch.current = null;
                return;
            }
            t.dx = Math.max(0, Math.min(dx, SWIPE_MAX));
            setShift(t.dx);
        },
        onTouchEnd: (e: React.TouchEvent) => {
            stopHold();
            // After a hold, cancel the click the lifting finger makes: it would land on the menu that just opened.
            if (held.current && e.cancelable) e.preventDefault();
            if ((touch.current?.dx ?? 0) >= SWIPE_REPLY) {
                onMode({ kind: 'reply', message });
                // No menu from the click that ends a swipe.
                held.current = true;
            }
            touch.current = null;
            setShift(0);
        },
        onTouchCancel: () => {
            stopHold();
            touch.current = null;
            setShift(0);
        },
    };

    return (
        <li
            id={`social-chat-msg-${message.id}`}
            className={classNames('social-chat__msg', {
                'social-chat__msg--own': own,
                'social-chat__msg--first': first,
            })}
        >
            {!own && (
                <span className='social-chat__gutter'>
                    {first && (
                        <button
                            type='button'
                            className='social-chat__avatar-button'
                            aria-label={localize('Profile of {{name}}', { name: message.name })}
                            onClick={() => onProfile(message.uid, message.name, message.color)}
                        >
                            <Avatar
                                uid={message.uid}
                                name={message.name}
                                color={message.color}
                                online={state.online_uids.includes(message.uid)}
                            />
                        </button>
                    )}
                </span>
            )}
            <div
                className={classNames('social-chat__body', { 'social-chat__body--swiping': shift > 0 })}
                style={shift ? { transform: `translateX(${shift}px)` } : undefined}
                {...gestures}
            >
                {shift > 0 && (
                    <span
                        className='social-chat__swipe-reply'
                        style={{ opacity: Math.min(1, shift / SWIPE_REPLY) }}
                        aria-hidden='true'
                    >
                        <ReplyIcon size={16} />
                    </span>
                )}
                {first && !own && (
                    <button
                        type='button'
                        className='social-chat__name'
                        style={{ color }}
                        onClick={() => onProfile(message.uid, message.name, message.color)}
                    >
                        {message.name}
                        {top && (
                            <span className='social-chat__top' title={localize('Most active today')}>
                                <FlameIcon size={12} />
                            </span>
                        )}
                    </button>
                )}
                <div
                    role='button'
                    tabIndex={0}
                    className={classNames('social-chat__bubble', {
                        'social-chat__bubble--selected': active,
                        'social-chat__bubble--mention': mentioned,
                        'social-chat__bubble--card': !!card,
                    })}
                    style={own ? undefined : { borderInlineStartColor: color }}
                    aria-haspopup='menu'
                    aria-expanded={active}
                    aria-label={localize('Message from {{name}}: {{text}}', {
                        name: own ? localize('You') : message.name,
                        text: message.text,
                    })}
                    onClick={() => {
                        if (held.current) {
                            held.current = false;
                            return;
                        }
                        onMenu(message.id);
                    }}
                    // Right click (computers) and the phone's own long-press menu open this menu instead.
                    onContextMenu={e => {
                        e.preventDefault();
                        if (!active) openMenu();
                    }}
                    onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onMenu(message.id);
                        }
                    }}
                >
                    {message.reply && (
                        <span
                            className='social-chat__quote'
                            onClick={e => {
                                e.stopPropagation();
                                document
                                    .getElementById(`social-chat-msg-${message.reply?.id}`)
                                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }}
                        >
                            <b>{message.reply.name}</b>
                            <span>{message.reply.text}</span>
                        </span>
                    )}
                    {card ? (
                        <Card card={card} message={message} state={state} />
                    ) : (
                        <RichText text={message.text} names={names} me={state.name} onTag={onTag} />
                    )}
                    <span className='social-chat__stamp'>
                        {message.edited && <i>{localize('edited')} · </i>}
                        {timeOf(message.ts)}
                        {own &&
                            (state.pending.includes(message.id) ? (
                                <span className='social-chat__tick' title={localize('Sending…')}>
                                    <ClockIcon size={12} />
                                </span>
                            ) : (
                                <span className='social-chat__tick' title={localize('Sent')}>
                                    <CheckIcon size={13} />
                                </span>
                            ))}
                    </span>
                </div>
                {given.length > 0 && (
                    <span className='social-chat__reactions'>
                        {given.map(r => {
                            const uids = reactions[r.key] ?? [];
                            return (
                                <button
                                    key={r.key}
                                    type='button'
                                    className={classNames('social-chat__reaction', {
                                        'social-chat__reaction--mine': uids.includes(state.uid),
                                    })}
                                    aria-pressed={uids.includes(state.uid)}
                                    aria-label={`${r.emoji} ${uids.length}`}
                                    onClick={() => socialChat.react(message.id, r.key)}
                                >
                                    {r.emoji} {uids.length}
                                </button>
                            );
                        })}
                    </span>
                )}
            </div>
        </li>
    );
};

const copyText = async (text: string) => {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        // Older browsers, or no permission: copy through a hidden text box.
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch {
            ok = false;
        }
        area.remove();
        return ok;
    }
};

type TMessageMenuProps = {
    message: TChatMessage;
    state: TSocialChatState;
    onClose: () => void;
    onMode: (mode: TMode) => void;
    onCopied: () => void;
};

/** What holding (or tapping) a message opens: reactions, Reply, Copy, Edit and Delete, like WhatsApp. */
const MessageMenu = ({ message, state, onClose, onMode, onCopied }: TMessageMenuProps) => {
    const own = message.uid === state.uid;
    const [deleting, setDeleting] = React.useState(false);
    const mine = state.reactions[message.id] ?? {};
    const ready = state.status === 'ready';
    const first_ref = React.useRef<HTMLButtonElement>(null);
    React.useEffect(() => first_ref.current?.focus(), [deleting]);
    const act = (fn: () => void) => () => {
        fn();
        onClose();
    };
    return (
        <div className='social-chat__menu-layer'>
            <button
                type='button'
                className='social-chat__menu-backdrop'
                aria-label={localize('Close menu')}
                tabIndex={-1}
                onClick={onClose}
            />
            <div className='social-chat__menu' role='menu' aria-label={localize('Message options')}>
                <p className='social-chat__menu-preview'>
                    <b>{own ? localize('You') : message.name}</b>
                    <span>{message.text}</span>
                </p>
                {deleting ? (
                    <>
                        <p className='social-chat__menu-title'>{localize('Delete message?')}</p>
                        {own && (
                            <button
                                ref={first_ref}
                                type='button'
                                role='menuitem'
                                className='social-chat__menu-item social-chat__menu-item--danger'
                                disabled={!ready}
                                onClick={act(() => socialChat.remove(message.id))}
                            >
                                {localize('Delete for everyone')}
                            </button>
                        )}
                        <button
                            ref={own ? undefined : first_ref}
                            type='button'
                            role='menuitem'
                            className='social-chat__menu-item social-chat__menu-item--danger'
                            onClick={act(() => socialChat.hideForMe(message.id))}
                        >
                            {localize('Delete for me')}
                        </button>
                        <button
                            type='button'
                            role='menuitem'
                            className='social-chat__menu-item'
                            onClick={() => setDeleting(false)}
                        >
                            {localize('Cancel')}
                        </button>
                    </>
                ) : (
                    <>
                        <span className='social-chat__menu-emojis'>
                            {REACTIONS.map(r => (
                                <button
                                    key={r.key}
                                    type='button'
                                    role='menuitem'
                                    className={classNames('social-chat__emoji', {
                                        'social-chat__emoji--mine': (mine[r.key] ?? []).includes(state.uid),
                                    })}
                                    aria-label={localize('React {{emoji}}', { emoji: r.emoji })}
                                    disabled={!ready}
                                    onClick={act(() => socialChat.react(message.id, r.key))}
                                >
                                    {r.emoji}
                                </button>
                            ))}
                        </span>
                        <button
                            ref={first_ref}
                            type='button'
                            role='menuitem'
                            className='social-chat__menu-item'
                            onClick={act(() => onMode({ kind: 'reply', message }))}
                        >
                            <ReplyIcon /> {localize('Reply')}
                        </button>
                        <button
                            type='button'
                            role='menuitem'
                            className='social-chat__menu-item'
                            onClick={act(() => {
                                copyText(message.text).then(ok => ok && onCopied());
                            })}
                        >
                            <CopyIcon /> {localize('Copy')}
                        </button>
                        {own && canEdit(message, state.uid) && (
                            <button
                                type='button'
                                role='menuitem'
                                className='social-chat__menu-item'
                                onClick={act(() => onMode({ kind: 'edit', message }))}
                            >
                                <EditIcon /> {localize('Edit')}
                            </button>
                        )}
                        <button
                            type='button'
                            role='menuitem'
                            className='social-chat__menu-item social-chat__menu-item--danger'
                            onClick={() => setDeleting(true)}
                        >
                            <TrashIcon /> {localize('Delete')}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};

type TTradePickerProps = {
    trades: TTradeLike[];
    names: Record<string, string>;
    onPick: (trade: TTradeLike) => void;
    onPickAll: () => void;
    onClose: () => void;
};

/** This account's finished bot trades, newest first: pick one to post its receipt. */
const TradePicker = ({ trades, names, onPick, onPickAll, onClose }: TTradePickerProps) => (
    <div className='social-chat__menu-layer'>
        <button
            type='button'
            className='social-chat__menu-backdrop'
            aria-label={localize('Close')}
            tabIndex={-1}
            onClick={onClose}
        />
        <div className='social-chat__menu social-chat__picker' role='dialog' aria-label={localize('Share a trade')}>
            <p className='social-chat__menu-title'>{localize('Share a trade')}</p>
            {trades.length > 1 && (
                <button type='button' className='social-chat__share-all' onClick={onPickAll}>
                    <ReceiptIcon />
                    {localize('Share all {{n}} trades', { n: trades.length })}
                </button>
            )}
            <ul className='social-chat__trades'>
                {trades.slice(0, MAX_PICK).map((trade, i) => {
                    const profit = Number(trade.profit) || 0;
                    const ref = trade.transaction_ids?.buy ?? trade.contract_id ?? i;
                    return (
                        <li key={String(ref)}>
                            <button type='button' className='social-chat__trade' onClick={() => onPick(trade)}>
                                <span
                                    className={classNames('social-chat__trade-icon', {
                                        'social-chat__trade-icon--loss': profit <= 0,
                                    })}
                                >
                                    {profit > 0 ? <RiseIcon size={16} /> : <FallIcon size={16} />}
                                </span>
                                <span className='social-chat__trade-name'>
                                    <b>{marketName(trade, names) || localize('Trade')}</b>
                                    <span>
                                        {[
                                            tradeType(trade),
                                            trade.transaction_ids?.buy && `#${trade.transaction_ids.buy}`,
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </span>
                                </span>
                                <b
                                    className={classNames('social-chat__trade-profit', {
                                        'social-chat__trade-profit--loss': profit <= 0,
                                    })}
                                >
                                    {profit > 0 ? '+' : '-'}
                                    {Math.abs(profit).toFixed(2)} {trade.currency}
                                </b>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    </div>
);

type TComposerProps = {
    state: TSocialChatState;
    mode: TMode;
    onMode: (mode: TMode) => void;
    names: string[];
    /** This account's bot trades, newest first, to share as cards. */
    trades: TTradeLike[];
};

const Composer = ({ state, mode, onMode, names, trades }: TComposerProps) => {
    const [text, setText] = React.useState('');
    const [more, setMore] = React.useState(false);
    const input = React.useRef<HTMLTextAreaElement>(null);
    const editing = mode?.kind === 'edit';
    const polling = mode?.kind === 'poll';
    React.useEffect(() => {
        if (mode?.kind === 'edit') setText(mode.message.text);
        if (mode) input.current?.focus();
    }, [mode]);
    const change = (value: string) => {
        setText(value);
        if (!editing) socialChat.typingChanged(value);
    };
    const submit = async () => {
        if (mode?.kind === 'edit') {
            if (await socialChat.edit(mode.message.id, text)) {
                setText('');
                onMode(null);
            }
            return;
        }
        const body = polling ? `${POLL_PREFIX}${text.trim()}` : text;
        if (await socialChat.send(body, mode?.kind === 'reply' ? mode.message : undefined)) {
            setText('');
            onMode(null);
        }
    };
    const [picking, setPicking] = React.useState(false);
    const market_names = marketNames();
    const done = trades.filter(t => t.is_completed);
    const session_text = sessionText(trades);
    const share = async (body: string | null) => {
        setMore(false);
        if (body) await socialChat.send(body);
    };
    const query = editing || polling ? null : mentionQuery(text);
    const suggestions =
        query === null
            ? []
            : names.filter(n => n !== state.name && n.toLowerCase().startsWith(query.toLowerCase())).slice(0, 5);
    const pickName = (name: string) => {
        change(text.replace(/@[^@\n]*$/u, `@${name} `));
        input.current?.focus();
    };
    const max = polling ? MAX_TEXT - POLL_PREFIX.length : MAX_TEXT;
    const left = max - text.length;
    const ready = state.status === 'ready';
    return (
        <div className='social-chat__footer'>
            {state.typing.length > 0 && (
                <p className='social-chat__typing' aria-live='polite'>
                    <span className='social-chat__typing-dots' aria-hidden='true'>
                        <i />
                        <i />
                        <i />
                    </span>
                    {typingText(state.typing)}
                </p>
            )}
            {suggestions.length > 0 && (
                <div className='social-chat__suggest' role='listbox' aria-label={localize('Mention someone')}>
                    {suggestions.map(name => (
                        <button
                            key={name}
                            type='button'
                            role='option'
                            aria-selected='false'
                            className='social-chat__suggest-item'
                            onMouseDown={e => e.preventDefault()}
                            onClick={() => pickName(name)}
                        >
                            @{name}
                        </button>
                    ))}
                </div>
            )}
            {mode && (
                <div className='social-chat__mode'>
                    <span>
                        <b>
                            {mode.kind === 'edit' && localize('Editing your message')}
                            {mode.kind === 'poll' && localize('New poll: the room votes Rise or Fall')}
                            {mode.kind === 'reply' &&
                                localize('Replying to {{name}}', {
                                    name: mode.message.uid === state.uid ? localize('yourself') : mode.message.name,
                                })}
                        </b>
                        {mode.kind === 'reply' && <span>{mode.message.text}</span>}
                    </span>
                    <button
                        type='button'
                        aria-label={localize('Cancel')}
                        onClick={() => {
                            if (editing || polling) setText('');
                            onMode(null);
                        }}
                    >
                        <CloseIcon />
                    </button>
                </div>
            )}
            {more && (
                <div className='social-chat__more' role='menu' aria-label={localize('Share')}>
                    <button
                        type='button'
                        role='menuitem'
                        className='social-chat__menu-item'
                        onClick={() => {
                            setMore(false);
                            onMode({ kind: 'poll' });
                        }}
                    >
                        <PollIcon /> {localize('Rise/Fall poll')}
                    </button>
                    <button
                        type='button'
                        role='menuitem'
                        className='social-chat__menu-item'
                        disabled={!done.length}
                        onClick={() => {
                            setMore(false);
                            setPicking(true);
                        }}
                    >
                        <ReceiptIcon /> {localize('Share a trade')}
                    </button>
                    <button
                        type='button'
                        role='menuitem'
                        className='social-chat__menu-item'
                        disabled={!session_text || state.sending}
                        onClick={() => share(session_text)}
                    >
                        <ChartIcon /> {localize('Share my session results')}
                    </button>
                    {!done.length && (
                        <p className='social-chat__hint'>{localize('Run a bot to share your trade results here.')}</p>
                    )}
                </div>
            )}
            {picking && (
                <TradePicker
                    trades={done}
                    names={market_names}
                    onClose={() => setPicking(false)}
                    onPick={trade => {
                        setPicking(false);
                        share(tradeText(trade, market_names));
                    }}
                    onPickAll={() => {
                        setPicking(false);
                        share(tradesText(done));
                    }}
                />
            )}
            <form
                className='social-chat__composer'
                onSubmit={e => {
                    e.preventDefault();
                    submit();
                }}
            >
                {!editing && (
                    <button
                        type='button'
                        className={classNames('social-chat__plus', { 'social-chat__plus--open': more })}
                        aria-label={localize('Polls and trade cards')}
                        aria-expanded={more}
                        disabled={!ready}
                        onClick={() => setMore(m => !m)}
                    >
                        <PlusIcon size={20} />
                    </button>
                )}
                <textarea
                    ref={input}
                    value={text}
                    rows={1}
                    maxLength={max}
                    placeholder={
                        polling ? localize('Ask the room, e.g. V75 next 5 ticks?') : localize('Share an idea…')
                    }
                    aria-label={localize('Message')}
                    disabled={!ready}
                    onChange={e => change(e.target.value)}
                    onFocus={() => setMore(false)}
                    onBlur={() => socialChat.stopTyping()}
                    onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (suggestions.length) pickName(suggestions[0]);
                            else submit();
                        }
                    }}
                />
                {left < 100 && <span className='social-chat__left'>{left}</span>}
                <button
                    type='submit'
                    className='social-chat__primary'
                    disabled={!ready || state.sending || !text.trim()}
                >
                    {editing && <Localize i18n_default_text='Save' />}
                    {polling && <Localize i18n_default_text='Ask' />}
                    {!editing && !polling && <Localize i18n_default_text='Send' />}
                </button>
            </form>
        </div>
    );
};

const joinedText = (joined?: number) =>
    joined
        ? localize('Joined {{date}}', {
              date: new Date(joined).toLocaleDateString([], { month: 'long', year: 'numeric' }),
          })
        : '';

const MyProfile = ({ state, onClose }: { state: TSocialChatState; onClose: () => void }) => {
    const profile = state.profile;
    const [name, setName] = React.useState(profile?.name ?? state.name);
    const [bio, setBio] = React.useState(profile?.bio ?? '');
    const [market, setMarket] = React.useState(profile?.market ?? '');
    const [color, setColor] = React.useState(socialChat.color);
    const [saving, setSaving] = React.useState(false);
    return (
        <form
            className='social-chat__profile-form'
            onSubmit={async e => {
                e.preventDefault();
                setSaving(true);
                const ok = await socialChat.saveProfile({ name, bio, market, color });
                setSaving(false);
                if (ok) onClose();
            }}
        >
            <div className='social-chat__profile-top'>
                <Avatar uid={state.uid} name={name || state.name} color={color} online large />
                <span className='social-chat__joined'>{joinedText(profile?.joined)}</span>
            </div>
            <fieldset className='social-chat__colors'>
                <legend>{localize('Avatar colour')}</legend>
                {AVATAR_COLORS.map((c, i) => (
                    <label key={c} className='social-chat__swatch' style={{ background: c }}>
                        <input
                            type='radio'
                            name='social-chat-color'
                            checked={color === i}
                            aria-label={localize('Colour {{n}}', { n: i + 1 })}
                            onChange={() => setColor(i)}
                        />
                    </label>
                ))}
            </fieldset>
            <label htmlFor='social-chat-profile-name'>{localize('Name')}</label>
            <input
                id='social-chat-profile-name'
                value={name}
                maxLength={MAX_NAME}
                onChange={e => setName(e.target.value)}
            />
            {hasLink(name) && (
                <span className='social-chat__hint' role='alert'>
                    {localize("Names can't look like a web address (like site.co.ke).")}
                </span>
            )}
            <label htmlFor='social-chat-profile-bio'>{localize('About you')}</label>
            <textarea
                id='social-chat-profile-bio'
                value={bio}
                rows={2}
                maxLength={MAX_BIO}
                placeholder={localize('e.g. Digits trader, I like Over 3 on Volatility 75')}
                onChange={e => setBio(e.target.value)}
            />
            <label htmlFor='social-chat-profile-market'>{localize('Favourite market')}</label>
            <input
                id='social-chat-profile-market'
                value={market}
                maxLength={MAX_MARKET}
                list='social-chat-markets'
                placeholder={localize('e.g. Volatility 75')}
                onChange={e => setMarket(e.target.value)}
            />
            <datalist id='social-chat-markets'>
                {MARKETS.map(m => (
                    <option key={m} value={m} />
                ))}
            </datalist>
            <button type='submit' className='social-chat__primary' disabled={saving || !isValidName(name)}>
                {localize('Save profile')}
            </button>
        </form>
    );
};

type TViewed = { uid: string; name: string; color?: number };

const TheirProfile = ({ state, viewed }: { state: TSocialChatState; viewed: TViewed }) => {
    const [profile, setProfile] = React.useState<TChatProfile | null | undefined>(undefined);
    React.useEffect(() => {
        let live = true;
        socialChat.loadProfile(viewed.uid).then(p => live && setProfile(p));
        return () => {
            live = false;
        };
    }, [viewed.uid]);
    const online = state.online_uids.includes(viewed.uid);
    const count = state.messages.filter(m => m.uid === viewed.uid).length;
    const name = profile?.name ?? viewed.name;
    return (
        <div className='social-chat__profile-card'>
            <Avatar uid={viewed.uid} name={name} color={profile?.color ?? viewed.color} online={online} large />
            <b className='social-chat__profile-name'>{name}</b>
            <span className={classNames('social-chat__status', { 'social-chat__status--online': online })}>
                {online ? localize('Online now') : localize('Offline')}
            </span>
            {profile === undefined && <span className='social-chat__muted'>{localize('Loading…')}</span>}
            {profile?.bio && <p className='social-chat__bio'>{profile.bio}</p>}
            <dl className='social-chat__facts'>
                {profile?.market && (
                    <>
                        <dt>{localize('Favourite market')}</dt>
                        <dd>{profile.market}</dd>
                    </>
                )}
                <dt>{localize('Recent messages')}</dt>
                <dd>{count}</dd>
                {profile?.joined && (
                    <>
                        <dt>{localize('Member since')}</dt>
                        <dd>{new Date(profile.joined).toLocaleDateString([], { month: 'short', year: 'numeric' })}</dd>
                    </>
                )}
            </dl>
        </div>
    );
};

const ProfileSheet = ({
    state,
    viewed,
    onClose,
}: {
    state: TSocialChatState;
    viewed: TViewed;
    onClose: () => void;
}) => {
    const mine = viewed.uid === state.uid;
    return (
        <div className='social-chat__sheet' role='dialog' aria-label={mine ? localize('Your profile') : viewed.name}>
            <header className='social-chat__sheet-head'>
                <b>{mine ? localize('Your profile') : localize('Profile')}</b>
                <button type='button' className='social-chat__close' aria-label={localize('Back')} onClick={onClose}>
                    <CloseIcon />
                </button>
            </header>
            {mine ? <MyProfile state={state} onClose={onClose} /> : <TheirProfile state={state} viewed={viewed} />}
        </div>
    );
};

/**
 * Fits the chat to the part of the screen the keyboard leaves free. Phone browsers open the keyboard over the page
 * without resizing it, so a full-screen panel's message box would sit under the keyboard. The visual viewport is
 * the visible part: the panel follows its top and height (the stylesheet uses them on phones only).
 */
const useKeyboardSafeArea = (panel: React.RefObject<HTMLElement>, onResize: () => void) => {
    const resized = React.useRef(onResize);
    resized.current = onResize;
    React.useEffect(() => {
        const viewport = window.visualViewport;
        if (!viewport) return undefined;
        let frame = 0;
        const update = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                const el = panel.current;
                if (!el) return;
                el.style.setProperty('--social-chat-top', `${Math.max(0, viewport.offsetTop)}px`);
                el.style.setProperty('--social-chat-height', `${viewport.height}px`);
                resized.current();
            });
        };
        update();
        viewport.addEventListener('resize', update);
        viewport.addEventListener('scroll', update);
        return () => {
            cancelAnimationFrame(frame);
            viewport.removeEventListener('resize', update);
            viewport.removeEventListener('scroll', update);
        };
    }, [panel]);
};

const ChatPanel = ({ state, trades }: { state: TSocialChatState; trades: TTradeLike[] }) => {
    const [search, setSearch] = React.useState<string | null>(null);
    const names = React.useMemo(() => roomNames(state.messages), [state.messages]);
    const top = React.useMemo(() => topChatter(state.messages), [state.messages]);
    const mood = roomMood(state.messages, state.reactions);
    const shown = search === null ? state.messages : searchMessages(state.messages, search);
    const showTag = (tag: string) => {
        setMenu(null);
        setSearch(tag);
    };
    const list_ref = React.useRef<HTMLUListElement>(null);
    const panel_ref = React.useRef<HTMLElement>(null);
    useKeyboardSafeArea(panel_ref, () => {
        // Keep the newest message in view when the keyboard opens and the list gets shorter.
        if (at_bottom.current && list_ref.current) list_ref.current.scrollTop = list_ref.current.scrollHeight;
    });
    const at_bottom = React.useRef(true);
    const [new_below, setNewBelow] = React.useState(0);
    const [menu, setMenu] = React.useState<string | null>(null);
    const [copied, setCopied] = React.useState(false);
    const [mode, setMode] = React.useState<TMode>(null);
    const [viewed, setViewed] = React.useState<TViewed | null>(null);
    const [tip, setTip] = React.useState(() => {
        try {
            return !localStorage.getItem(TIP_KEY);
        } catch {
            return false;
        }
    });
    const hideTip = () => {
        setTip(false);
        try {
            localStorage.setItem(TIP_KEY, '1');
        } catch {
            // private mode: the tip shows again next time
        }
    };
    const count = state.messages.length;
    const last_id = state.messages[count - 1]?.id;

    const toBottom = () => {
        const list = list_ref.current;
        if (list) list.scrollTop = list.scrollHeight;
        at_bottom.current = true;
        setNewBelow(0);
    };
    React.useEffect(() => {
        if (at_bottom.current) toBottom();
        else if (last_id) setNewBelow(n => n + 1);
    }, [last_id, state.name]);
    // A message being replied to or edited that is deleted meanwhile.
    React.useEffect(() => {
        if (mode && 'message' in mode && !state.messages.some(m => m.id === mode.message.id)) setMode(null);
    }, [state.messages, mode]);
    // The message whose menu is open, gone if it is deleted meanwhile.
    const menu_message = menu ? state.messages.find(m => m.id === menu) : undefined;
    React.useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), COPIED_MS);
        return () => clearTimeout(timer);
    }, [copied]);
    const escape = React.useRef<() => void>(() => undefined);
    escape.current = () => {
        if (viewed) setViewed(null);
        else if (menu) setMenu(null);
        else if (search !== null) setSearch(null);
        else if (mode) setMode(null);
        else socialChat.closeChat();
    };
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && escape.current();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const showProfile = (uid: string, name: string, color?: number) => {
        setMenu(null);
        setViewed({ uid, name, color });
    };

    return (
        <section
            ref={panel_ref}
            className='social-chat'
            role='dialog'
            aria-label={localize('Community chat')}
            data-testid='dt_social_chat'
        >
            <header className='social-chat__head'>
                {state.name && state.uid && (
                    <button
                        type='button'
                        className='social-chat__avatar-button'
                        aria-label={localize('Your profile')}
                        onClick={() => showProfile(state.uid, state.name)}
                    >
                        <Avatar uid={state.uid} name={state.name} color={socialChat.color} />
                    </button>
                )}
                <span className='social-chat__heading'>
                    <b className='social-chat__title'>
                        <Localize i18n_default_text='Community chat' />
                    </b>
                    {state.status === 'ready' && (
                        <span className='social-chat__online'>
                            <span className='social-chat__dot' aria-hidden='true' />
                            <Localize i18n_default_text='{{n}} online' values={{ n: state.online }} />
                            {mood && (
                                <span
                                    className={classNames('social-chat__mood', {
                                        'social-chat__mood--bear': mood.bullish < 50,
                                    })}
                                    title={localize(
                                        'Room mood: {{up}} Rise and {{down}} Fall votes in the last 3 hours',
                                        {
                                            up: mood.up,
                                            down: mood.down,
                                        }
                                    )}
                                >
                                    <span className='social-chat__mood-bar' aria-hidden='true'>
                                        <i style={{ width: `${mood.bullish}%` }} />
                                    </span>
                                    {mood.bullish >= 50
                                        ? localize('{{n}}% bullish', { n: mood.bullish })
                                        : localize('{{n}}% bearish', { n: 100 - mood.bullish })}
                                </span>
                            )}
                        </span>
                    )}
                </span>
                {state.name && (
                    <>
                        <button
                            type='button'
                            className={classNames('social-chat__icon', {
                                'social-chat__icon--on': search !== null,
                            })}
                            aria-label={localize('Search messages')}
                            aria-pressed={search !== null}
                            onClick={() => setSearch(q => (q === null ? '' : null))}
                        >
                            <SearchIcon />
                        </button>
                        <button
                            type='button'
                            className='social-chat__icon'
                            aria-label={state.muted ? localize('Turn sound on') : localize('Mute new messages')}
                            aria-pressed={state.muted}
                            onClick={() => socialChat.toggleMute()}
                        >
                            {state.muted ? <BellOffIcon /> : <BellIcon />}
                        </button>
                    </>
                )}
                <button
                    type='button'
                    className='social-chat__close'
                    aria-label={localize('Close')}
                    onClick={() => socialChat.closeChat()}
                >
                    <CloseIcon />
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
                    {search !== null && (
                        <div className='social-chat__search'>
                            <input
                                type='text'
                                enterKeyHint='search'
                                value={search}
                                autoFocus
                                placeholder={localize('Search messages or #tags')}
                                aria-label={localize('Search')}
                                onChange={e => setSearch(e.target.value)}
                            />
                            <button type='button' aria-label={localize('Close search')} onClick={() => setSearch(null)}>
                                <CloseIcon />
                            </button>
                        </div>
                    )}
                    {tip && (
                        <p className='social-chat__tip'>
                            <span>
                                {localize(
                                    'Tip: tap and hold a message to react, reply, copy, edit or delete it. Swipe a message right to reply. Tap + for Rise/Fall polls and trade cards, and type @ to mention someone.'
                                )}
                            </span>
                            <button type='button' aria-label={localize('Got it')} onClick={hideTip}>
                                {localize('Got it')}
                            </button>
                        </p>
                    )}
                    <ul
                        className='social-chat__list'
                        ref={list_ref}
                        onScroll={e => {
                            const el = e.currentTarget;
                            at_bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                            if (at_bottom.current && new_below) setNewBelow(0);
                        }}
                    >
                        {state.status === 'connecting' && !count && (
                            <li className='social-chat__empty'>{localize('Connecting…')}</li>
                        )}
                        {state.status === 'ready' && !count && (
                            <li className='social-chat__empty'>{localize('No messages yet. Say hello!')}</li>
                        )}
                        {search !== null && search.trim() !== '' && !shown.length && (
                            <li className='social-chat__empty'>
                                {localize('No messages match “{{q}}”.', { q: search.trim() })}
                            </li>
                        )}
                        {shown.map((m, i) => {
                            const prev = shown[i - 1];
                            const new_day = !prev || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString();
                            const first = new_day || prev.uid !== m.uid || m.ts - prev.ts > 5 * 60 * 1000;
                            return (
                                <React.Fragment key={m.id}>
                                    {new_day && (
                                        <li className='social-chat__day' role='separator'>
                                            <span>{dayOf(m.ts)}</span>
                                        </li>
                                    )}
                                    <Message
                                        message={m}
                                        state={state}
                                        first={first}
                                        active={menu === m.id}
                                        onMenu={setMenu}
                                        onMode={setMode}
                                        onProfile={showProfile}
                                        names={names}
                                        top={top === m.uid}
                                        onTag={showTag}
                                    />
                                </React.Fragment>
                            );
                        })}
                    </ul>
                    {new_below > 0 && (
                        <button type='button' className='social-chat__jump' onClick={toBottom}>
                            {localize('{{n}} new', { n: new_below })} <ArrowDownIcon size={14} />
                        </button>
                    )}
                    <Composer state={state} mode={mode} onMode={setMode} names={names} trades={trades} />
                </>
            )}
            {copied && (
                <p className='social-chat__toast' role='status'>
                    {localize('Message copied')}
                </p>
            )}
            {menu_message && (
                <MessageMenu
                    key={menu_message.id}
                    message={menu_message}
                    state={state}
                    onClose={() => setMenu(null)}
                    onMode={setMode}
                    onCopied={() => setCopied(true)}
                />
            )}
            {viewed && <ProfileSheet state={state} viewed={viewed} onClose={() => setViewed(null)} />}
        </section>
    );
};

type TSocialChatProps = {
    logged_in: boolean;
    /**
     * Phones: a bubble that stays on screen when the header slides off the top. It docks at the end of the Run bar
     * when there is one, and floats in the corner otherwise (see chat-bubble-place.tsx). Desktop: a header icon.
     */
    floating?: boolean;
};

/** The chat icon (logged-in users only) and the chat window it opens. */
const SocialChat = observer(({ logged_in, floating = false }: TSocialChatProps) => {
    const { client, transactions } = useStore() ?? {};
    const first_name = client?.account_settings?.first_name ?? '';
    // This account's bot trades (newest first), for trade cards.
    const trades = (transactions?.transactions ?? [])
        .filter(t => t.type === transaction_elements.CONTRACT && typeof t.data === 'object')
        .map(t => t.data as TTradeLike);
    const state = useSocialChat();
    const dock = useChatBubbleDock();
    const bubble_hidden = useIsChatBubbleHidden();
    React.useEffect(() => socialChat.setLoggedIn(logged_in, first_name), [logged_in, first_name]);
    if (!logged_in) return null;
    const button = (
        <button
            type='button'
            className={classNames('social-chat-button', {
                'social-chat-button--active': state.open,
                'social-chat-button--floating': floating,
                'social-chat-button--docked': floating && !!dock,
            })}
            aria-label={
                state.mentions
                    ? localize('Community chat: {{n}} new messages, {{m}} mention you', {
                          n: state.unread,
                          m: state.mentions,
                      })
                    : state.unread
                      ? localize('Community chat: {{n}} new messages', { n: state.unread })
                      : localize('Community chat')
            }
            aria-expanded={state.open}
            data-testid='dt_social_chat_button'
            onClick={() => (state.open ? socialChat.closeChat() : socialChat.openChat())}
        >
            <ChatIcon />
            {state.unread > 0 && (
                <span
                    className={classNames('social-chat-button__badge', {
                        'social-chat-button__badge--mention': state.mentions > 0,
                    })}
                >
                    {state.mentions > 0 && '@'}
                    {state.unread > 99 ? '99+' : state.unread}
                </span>
            )}
        </button>
    );
    return (
        <>
            {floating ? !state.open && !bubble_hidden && createPortal(button, dock ?? document.body) : button}
            {state.open && createPortal(<ChatPanel state={state} trades={trades} />, document.body)}
        </>
    );
});

export default SocialChat;
