import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { getContractTypeDisplay, getDecimalPlaces, getMarketNamesMap } from '@/components/shared';
import { useStore } from '@/hooks/useStore';
import { trade_journal } from '@/utils/trade-journal/deriv-connection';
import {
    equityCurve,
    keyDate,
    summarize,
    TJournalStats,
    TJournalTrade,
    TMonthStats,
} from '@/utils/trade-journal/journal-data';
import { hasDayJournal, JOURNAL_TAGS, PAGE_SIZE, TJournalTag } from '@/utils/trade-journal/journal-store';
import { localize } from '@deriv-com/translations';
import './trade-journal.scss';

// ── Formatting ──

const MINUS = '\u2212';

const decimals = (currency: string) => {
    const places = Number(getDecimalPlaces(currency));
    return Number.isFinite(places) && places >= 0 ? places : 2;
};

/** "12.40", with the account currency's decimals. */
const amount = (value: number, currency: string) => {
    const places = decimals(currency);
    return new Intl.NumberFormat('en', { minimumFractionDigits: places, maximumFractionDigits: places }).format(
        Math.abs(value)
    );
};

/** "+12.40" / "−3.20" / "0.00". */
const signed = (value: number, currency: string) =>
    `${value > 0 ? '+' : value < 0 ? MINUS : ''}${amount(value, currency)}`;

/** "+12.40", or "+1.2k" from a thousand up: fits a calendar day on a phone. */
const signedShort = (value: number, currency: string) => {
    if (Math.abs(value) < 1000) return signed(value, currency);
    const sign = value > 0 ? '+' : MINUS;
    const short =
        Math.abs(value) >= 1e6 ? `${(Math.abs(value) / 1e6).toFixed(1)}M` : `${(Math.abs(value) / 1e3).toFixed(1)}k`;
    return `${sign}${short}`;
};

const percent = (share: number | null) => (share === null ? '–' : `${Math.round(share * 100)}%`);

/** 12,000: a count with the reader's digit grouping. */
const count = (n: number) => n.toLocaleString();

const tone = (value: number) => (value > 0 ? 'win' : value < 0 ? 'loss' : 'flat');

const clock = (epoch: number) =>
    new Date(epoch * 1000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });

const monthTitle = (year: number, month: number) =>
    new Date(year, month, 1).toLocaleDateString([], { month: 'long', year: 'numeric' });

const longDay = (key: string) =>
    keyDate(key).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const shortDay = (key: string) =>
    keyDate(key).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });

/** "GMT+3": the trader's own time zone, which the calendar's days and times are in. */
export const timeZoneLabel = (date = new Date()) => {
    const offset = -date.getTimezoneOffset();
    const hours = Math.trunc(Math.abs(offset) / 60);
    const minutes = Math.abs(offset) % 60;
    if (!offset) return 'GMT';
    return `GMT${offset > 0 ? '+' : MINUS}${hours}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
};

const duration = (seconds: number) => {
    if (seconds < 60) return `${seconds}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
};

const marketName = (symbol: string) =>
    (getMarketNamesMap() as Record<string, string>)[symbol.toUpperCase()] || symbol || localize('Unknown market');

const contractName = (trade: TJournalTrade) => {
    const name = getContractTypeDisplay(trade.contract_type) || trade.contract_type || localize('Contract');
    return trade.barrier === undefined ? name : `${name} ${trade.barrier}`;
};

const tagLabel = (tag: TJournalTag) =>
    ({
        followed_plan: localize('Followed my plan'),
        broke_rules: localize('Broke my rules'),
        patient: localize('Patient'),
        fomo: localize('FOMO'),
        revenge: localize('Revenge trade'),
        overtraded: localize('Overtraded'),
        good_risk: localize('Good risk management'),
        news: localize('News / volatility'),
    })[tag];

const WEEKDAYS = () => [
    localize('Mon'),
    localize('Tue'),
    localize('Wed'),
    localize('Thu'),
    localize('Fri'),
    localize('Sat'),
    localize('Sun'),
];

// ── Icons ──

export const CalendarIcon = ({ size = 22 }: { size?: number }) => (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <rect x='3' y='4.5' width='18' height='16.5' rx='2.5' stroke='currentColor' strokeWidth='1.8' />
        <path d='M3 9.5h18M8 2.75v3.5M16 2.75v3.5' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' />
        <rect x='6.5' y='12.5' width='3' height='3' rx='0.6' fill='currentColor' />
        <rect x='10.5' y='12.5' width='3' height='3' rx='0.6' fill='currentColor' opacity='0.45' />
        <rect x='14.5' y='12.5' width='3' height='3' rx='0.6' fill='currentColor' opacity='0.45' />
        <rect x='6.5' y='16.5' width='3' height='2.5' rx='0.6' fill='currentColor' opacity='0.45' />
    </svg>
);

const RefreshIcon = () => (
    <svg width='18' height='18' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
            d='M20 12a8 8 0 1 1-2.34-5.66M20 4v4.5h-4.5'
            stroke='currentColor'
            strokeWidth='2'
            strokeLinecap='round'
            strokeLinejoin='round'
        />
    </svg>
);

const CloseIcon = () => (
    <svg width='18' height='18' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path d='M6 6l12 12M18 6L6 18' stroke='currentColor' strokeWidth='2' strokeLinecap='round' />
    </svg>
);

const Chevron = ({ left }: { left?: boolean }) => (
    <svg width='18' height='18' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
            d={left ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}
            stroke='currentColor'
            strokeWidth='2'
            strokeLinecap='round'
            strokeLinejoin='round'
        />
    </svg>
);

const NoteIcon = ({ size = 12 }: { size?: number }) => (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <path
            d='M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4'
            stroke='currentColor'
            strokeWidth='2.2'
            strokeLinecap='round'
            strokeLinejoin='round'
        />
    </svg>
);

// ── Month statistics ──

const Kpi = ({
    label,
    value,
    detail,
    valueTone,
    children,
}: {
    label: string;
    value: string;
    detail?: string;
    valueTone?: string;
    children?: React.ReactNode;
}) => (
    <div className='trade-journal__kpi'>
        <span className='trade-journal__kpi-label'>{label}</span>
        <b className={classNames('trade-journal__kpi-value', valueTone && `trade-journal__tone--${valueTone}`)}>
            {value}
        </b>
        {children}
        {detail && <span className='trade-journal__kpi-detail'>{detail}</span>}
    </div>
);

const MonthKpis = ({ stats, currency }: { stats: TMonthStats; currency: string }) => (
    <div className='trade-journal__kpis'>
        <Kpi
            label={localize('Net P/L')}
            value={`${signed(stats.net, currency)} ${currency}`}
            valueTone={tone(stats.net)}
            detail={localize('{{days}} trading days · {{green}} green · {{red}} red', {
                days: stats.trading_days,
                green: stats.green_days,
                red: stats.red_days,
            })}
        />
        <Kpi
            label={localize('Win rate')}
            value={percent(stats.win_rate)}
            detail={localize('{{wins}} won · {{losses}} lost', {
                wins: count(stats.wins),
                losses: count(stats.losses),
            })}
        >
            <span className='trade-journal__meter' aria-hidden='true'>
                <span style={{ width: `${Math.round((stats.win_rate ?? 0) * 100)}%` }} />
            </span>
        </Kpi>
        <Kpi
            label={localize('Trades')}
            value={count(stats.trades)}
            detail={localize('Staked {{amount}}', { amount: amount(stats.stake, currency) })}
        />
        <Kpi
            label={localize('Profit factor')}
            value={stats.profit_factor === null ? (stats.wins ? '∞' : '–') : stats.profit_factor.toFixed(2)}
            detail={localize('Avg win {{win}} · avg loss {{loss}}', {
                win: stats.avg_win === null ? '–' : amount(stats.avg_win, currency),
                loss: stats.avg_loss === null ? '–' : amount(stats.avg_loss, currency),
            })}
        />
        <Kpi
            label={localize('Best day')}
            value={stats.best_day ? signed(stats.best_day.net, currency) : '–'}
            valueTone={stats.best_day ? 'win' : undefined}
            detail={stats.best_day ? shortDay(stats.best_day.key) : localize('No green day yet')}
        />
        <Kpi
            label={localize('Worst day')}
            value={stats.worst_day ? signed(stats.worst_day.net, currency) : '–'}
            valueTone={stats.worst_day ? 'loss' : undefined}
            detail={stats.worst_day ? shortDay(stats.worst_day.key) : localize('No red day')}
        />
    </div>
);

// ── Calendar ──

const DayCell = observer(({ day }: { day: { key: string; date: Date; in_month: boolean } }) => {
    const view = trade_journal.days_view.get(day.key);
    const trades = view?.trades.length ? view.trades : null;
    const status = view?.status ?? 'not_loaded';
    const stats = trades ? summarize(trades) : null;
    const journaled = hasDayJournal(trade_journal.notes.days[day.key]);
    const selected = trade_journal.selected_day === day.key;
    const max = trade_journal.max_abs_day;
    // Deeper colour for a bigger day, relative to the biggest on the calendar.
    const tint = stats && max > 0 ? 0.08 + 0.3 * Math.min(1, Math.abs(stats.net) / max) : 0;
    const { currency } = trade_journal;
    // Days of the month up to today that haven't been read (all) yet; greyed days of the months around are left be.
    const unread = day.in_month && day.key <= trade_journal.today_key && status !== 'loaded';
    // "12+ trades": the newest 12 have been read, the day has more.
    const more = unread && status !== 'loading' ? '+' : '';
    const label = stats
        ? localize('{{day}}: {{net}} {{currency}}, {{count}} trades', {
              day: longDay(day.key),
              net: signed(stats.net, currency),
              currency,
              count: `${count(stats.trades)}${more}`,
          })
        : unread
          ? localize('{{day}}: not loaded yet', { day: longDay(day.key) })
          : localize('{{day}}: no trades', { day: longDay(day.key) });
    return (
        <button
            type='button'
            className={classNames('trade-journal__day', {
                'trade-journal__day--outside': !day.in_month,
                'trade-journal__day--today': day.key === trade_journal.today_key,
                'trade-journal__day--selected': selected,
                'trade-journal__day--unread': unread && !stats,
                'trade-journal__day--loading': unread && status === 'loading',
                [`trade-journal__day--${stats ? tone(stats.net) : 'empty'}`]: true,
            })}
            style={{ '--tint': tint } as React.CSSProperties}
            aria-pressed={selected}
            aria-busy={unread && status === 'loading'}
            aria-label={journaled ? `${label} · ${localize('journaled')}` : label}
            onClick={() => trade_journal.selectDay(day.key)}
        >
            <span className='trade-journal__day-top'>
                <span className='trade-journal__day-num'>{day.date.getDate()}</span>
                {journaled && (
                    <span className='trade-journal__day-note'>
                        <NoteIcon size={11} />
                    </span>
                )}
            </span>
            {stats && (
                <>
                    <b className='trade-journal__day-pnl'>{signedShort(stats.net, currency)}</b>
                    <span className='trade-journal__day-meta'>
                        <span className='trade-journal__day-count'>
                            {stats.trades === 1 && !more
                                ? localize('1 trade')
                                : localize('{{count}} trades', { count: `${count(stats.trades)}${more}` })}
                        </span>
                        <span className='trade-journal__day-count-short'>
                            {stats.trades}
                            {more}
                        </span>
                        <span className='trade-journal__day-rate'> · {percent(stats.win_rate)}</span>
                    </span>
                </>
            )}
            {!stats && unread && status === 'loading' && <span className='trade-journal__day-skeleton' />}
            {!stats && unread && status !== 'loading' && (
                <span className='trade-journal__day-unread'>
                    <span className='trade-journal__day-unread-long'>{localize('Tap to load')}</span>
                    <span className='trade-journal__day-unread-short' aria-hidden='true'>
                        ···
                    </span>
                </span>
            )}
        </button>
    );
});

const WeekCell = observer(({ week, index }: { week: { key: string }[]; index: number }) => {
    const trades = week.flatMap(day => trade_journal.by_day.get(day.key) ?? []);
    const stats = summarize(trades);
    const days = week.filter(day => trade_journal.by_day.has(day.key)).length;
    return (
        <div className='trade-journal__week'>
            <span className='trade-journal__week-label'>{localize('Week {{n}}', { n: index + 1 })}</span>
            <b className={`trade-journal__tone--${tone(stats.net)}`}>
                {stats.trades ? signedShort(stats.net, trade_journal.currency) : '–'}
            </b>
            {stats.trades > 0 && (
                <span className='trade-journal__week-meta'>
                    <span>{localize('{{count}} trades', { count: count(stats.trades) })}</span>
                    <span>{localize('{{days}} trading days', { days })}</span>
                </span>
            )}
        </div>
    );
});

const Calendar = observer(() => (
    <div className='trade-journal__calendar' role='grid' aria-label={localize('Trading calendar')}>
        <div className='trade-journal__weekdays' role='row'>
            {WEEKDAYS().map(name => (
                <span key={name} role='columnheader'>
                    {name}
                </span>
            ))}
            <span role='columnheader' className='trade-journal__week-head'>
                {localize('Week')}
            </span>
        </div>
        {trade_journal.grid.map((week, index) => (
            <div key={week[0].key} className='trade-journal__week-row' role='row'>
                {week.map(day => (
                    <DayCell key={day.key} day={day} />
                ))}
                <WeekCell week={week} index={index} />
            </div>
        ))}
    </div>
));

// ── The selected day ──

/** The day's running P/L, trade by trade, from zero. */
const EquityCurve = ({ trades, currency }: { trades: TJournalTrade[]; currency: string }) => {
    const values = [0, ...equityCurve(trades)];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const width = 300;
    const height = 64;
    const x = (i: number) => (i / (values.length - 1)) * width;
    const y = (v: number) => 4 + (1 - (v - min) / span) * (height - 8);
    const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const last = values[values.length - 1];
    return (
        <figure className='trade-journal__curve'>
            <figcaption>
                <span>{localize('Running P/L')}</span>
                <span>
                    {localize('High {{high}} · low {{low}}', {
                        high: signed(max, currency),
                        low: signed(min, currency),
                    })}
                </span>
            </figcaption>
            <svg
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio='none'
                role='img'
                aria-label={localize('Running P/L through the day, ending at {{net}}', {
                    net: signed(last, currency),
                })}
            >
                <line x1='0' x2={width} y1={y(0)} y2={y(0)} className='trade-journal__curve-zero' />
                <polyline
                    points={`0,${y(0)} ${points} ${width},${y(0)}`}
                    className={`trade-journal__curve-area trade-journal__curve-area--${tone(last)}`}
                />
                <polyline
                    points={points}
                    className={`trade-journal__curve-line trade-journal__curve-line--${tone(last)}`}
                />
            </svg>
        </figure>
    );
};

const DaySummary = ({ stats, currency }: { stats: TJournalStats; currency: string }) => (
    <dl className='trade-journal__day-stats'>
        <div>
            <dt>{localize('Net P/L')}</dt>
            <dd className={`trade-journal__tone--${tone(stats.net)}`}>{signed(stats.net, currency)}</dd>
        </div>
        <div>
            <dt>{localize('Win rate')}</dt>
            <dd>
                {percent(stats.win_rate)}{' '}
                <small>
                    {count(stats.wins)}W · {count(stats.losses)}L
                </small>
            </dd>
        </div>
        <div>
            <dt>{localize('Staked')}</dt>
            <dd>{amount(stats.stake, currency)}</dd>
        </div>
        <div>
            <dt>{localize('Largest win / loss')}</dt>
            <dd>
                <span className='trade-journal__tone--win'>
                    {stats.largest_win === null ? '–' : signed(stats.largest_win, currency)}
                </span>
                {' / '}
                <span className='trade-journal__tone--loss'>
                    {stats.largest_loss === null ? '–' : signed(-stats.largest_loss, currency)}
                </span>
            </dd>
        </div>
    </dl>
);

const TradeRow = observer(({ trade, index }: { trade: TJournalTrade; index: number }) => {
    const [open, setOpen] = React.useState(false);
    const { currency } = trade_journal;
    const note = trade_journal.notes.trades[trade.id] ?? '';
    const held = trade.sell_time ? trade.sell_time - trade.buy_time : null;
    return (
        <li className={classNames('trade-journal__trade', { 'trade-journal__trade--open': open })}>
            <button
                type='button'
                className='trade-journal__trade-row'
                aria-expanded={open}
                onClick={() => setOpen(value => !value)}
            >
                <span className='trade-journal__trade-index'>{index + 1}</span>
                <span className='trade-journal__trade-time'>{clock(trade.buy_time)}</span>
                <span className='trade-journal__trade-what'>
                    <b>{contractName(trade)}</b>
                    <span>{marketName(trade.symbol)}</span>
                </span>
                <span className='trade-journal__trade-stake'>{amount(trade.stake, currency)}</span>
                <b className={`trade-journal__trade-pnl trade-journal__tone--${tone(trade.profit)}`}>
                    {signed(trade.profit, currency)}
                </b>
                {note && (
                    <span className='trade-journal__trade-noted' title={localize('Has a note')}>
                        <NoteIcon />
                    </span>
                )}
            </button>
            {open && (
                <div className='trade-journal__trade-details'>
                    <dl>
                        <div>
                            <dt>{localize('Bought')}</dt>
                            <dd>{clock(trade.buy_time)}</dd>
                        </div>
                        <div>
                            <dt>{localize('Sold')}</dt>
                            <dd>
                                {trade.sell_time ? clock(trade.sell_time) : '–'}
                                {held !== null && <small> ({duration(held)})</small>}
                            </dd>
                        </div>
                        <div>
                            <dt>{localize('Stake')}</dt>
                            <dd>{amount(trade.stake, currency)}</dd>
                        </div>
                        <div>
                            <dt>{localize('Sold for')}</dt>
                            <dd>{amount(trade.sell_price, currency)}</dd>
                        </div>
                        {trade.payout !== null && (
                            <div>
                                <dt>{localize('Potential payout')}</dt>
                                <dd>{amount(trade.payout, currency)}</dd>
                            </div>
                        )}
                        <div>
                            <dt>{localize('Contract ID')}</dt>
                            <dd>{trade.id}</dd>
                        </div>
                    </dl>
                    {trade.longcode && <p className='trade-journal__longcode'>{trade.longcode}</p>}
                    <label className='trade-journal__field'>
                        <span>{localize('Note on this trade')}</span>
                        <textarea
                            rows={2}
                            value={note}
                            placeholder={localize('Why you took it, how you managed it…')}
                            onChange={e => trade_journal.setTradeNote(trade.id, e.target.value)}
                        />
                    </label>
                </div>
            )}
        </li>
    );
});

const DayJournal = observer(() => {
    const day = trade_journal.selected_day;
    const journal = trade_journal.selected_journal;
    return (
        <section className='trade-journal__journal' aria-label={localize('Day journal')}>
            <h4>{localize('Day journal')}</h4>
            <div className='trade-journal__rating'>
                <span>{localize('Discipline')}</span>
                <div role='radiogroup' aria-label={localize('Discipline rating')}>
                    {[1, 2, 3, 4, 5].map(n => (
                        <button
                            key={n}
                            type='button'
                            role='radio'
                            aria-checked={journal.rating === n}
                            aria-label={localize('{{n}} of 5', { n })}
                            className={classNames('trade-journal__star', {
                                'trade-journal__star--on': n <= journal.rating,
                            })}
                            onClick={() => trade_journal.setRating(day, n)}
                        >
                            ★
                        </button>
                    ))}
                </div>
            </div>
            <div className='trade-journal__tags'>
                {JOURNAL_TAGS.map(tag => (
                    <button
                        key={tag}
                        type='button'
                        aria-pressed={journal.tags.includes(tag)}
                        className={classNames('trade-journal__tag', `trade-journal__tag--${tag}`, {
                            'trade-journal__tag--on': journal.tags.includes(tag),
                        })}
                        onClick={() => trade_journal.toggleTag(day, tag)}
                    >
                        {tagLabel(tag)}
                    </button>
                ))}
            </div>
            <label className='trade-journal__field'>
                <span>{localize('Notes')}</span>
                <textarea
                    rows={5}
                    value={journal.note}
                    placeholder={localize(
                        'Your plan for the day, what went well, what you will do differently next time…'
                    )}
                    onChange={e => trade_journal.setDayNote(day, e.target.value)}
                />
            </label>
            <p
                className={classNames('trade-journal__saved', {
                    'trade-journal__saved--error': !trade_journal.is_saved,
                })}
            >
                {trade_journal.is_saved
                    ? localize('Saved on this device, for this account')
                    : localize('Could not save: this browser’s storage is full or blocked.')}
            </p>
        </section>
    );
});

/** The day panel without trades: being read, not read yet (with a button), or a day without trades. */
const DayEmpty = observer(() => {
    const { status } = trade_journal.selected;
    const unread = trade_journal.selected_day <= trade_journal.today_key && status !== 'loaded';
    if (unread && status === 'loading') {
        return <p className='trade-journal__empty'>{localize('Loading this day’s trades…')}</p>;
    }
    if (unread) {
        return (
            <div className='trade-journal__empty'>
                <p>{localize('This day’s trades aren’t loaded yet.')}</p>
                <button
                    type='button'
                    className='trade-journal__more-button'
                    onClick={() => trade_journal.loadDay(trade_journal.selected_day)}
                >
                    {localize('Load this day')}
                </button>
            </div>
        );
    }
    return <p className='trade-journal__empty'>{localize('No closed trades on this day.')}</p>;
});

/** Under a day's trades, when only its newest have been read. */
const DayMore = observer(() => {
    const { status, trades } = trade_journal.selected;
    const unread = trade_journal.selected_day <= trade_journal.today_key && status !== 'loaded';
    if (!unread) return null;
    if (status === 'loading') {
        return (
            <p className='trade-journal__more' role='status'>
                {localize('Loading the rest of this day…')}
            </p>
        );
    }
    return (
        <div className='trade-journal__more'>
            <span>{localize('Showing this day’s latest {{count}} trades.', { count: count(trades.length) })}</span>
            <button
                type='button'
                className='trade-journal__more-button'
                onClick={() =>
                    trade_journal.selected_can_load_more
                        ? trade_journal.loadMoreDay()
                        : trade_journal.loadDay(trade_journal.selected_day)
                }
            >
                {localize('Load more')}
            </button>
        </div>
    );
});

/** Trades shown at a time in a day's list: a busy bot's day can have thousands. */
const LIST_STEP = 200;

const TradeList = ({ trades }: { trades: TJournalTrade[] }) => {
    const [shown, setShown] = React.useState(LIST_STEP);
    const rest = trades.length - shown;
    return (
        <>
            <ol className='trade-journal__trades'>
                {trades.slice(0, shown).map((trade, index) => (
                    <TradeRow key={trade.id} trade={trade} index={index} />
                ))}
            </ol>
            {rest > 0 && (
                <button
                    type='button'
                    className='trade-journal__more-button trade-journal__show-more'
                    onClick={() => setShown(n => n + LIST_STEP)}
                >
                    {localize('Show {{count}} more of {{left}}', {
                        count: count(Math.min(LIST_STEP, rest)),
                        left: count(rest),
                    })}
                </button>
            )}
        </>
    );
};

const DayPanel = observer(() => {
    const trades = trade_journal.selected_trades;
    const stats = summarize(trades);
    const { currency } = trade_journal;
    return (
        <aside className='trade-journal__day-panel' aria-label={longDay(trade_journal.selected_day)}>
            <header className='trade-journal__day-head'>
                <h3>{longDay(trade_journal.selected_day)}</h3>
                <span>
                    {trades.length === 1
                        ? localize('1 trade')
                        : localize('{{count}} trades', { count: count(trades.length) })}
                </span>
            </header>
            {trades.length > 0 ? (
                <>
                    <DaySummary stats={stats} currency={currency} />
                    {trades.length > 1 && <EquityCurve trades={trades} currency={currency} />}
                    <div className='trade-journal__trades-head' aria-hidden='true'>
                        <span>#</span>
                        <span>{localize('Time')}</span>
                        <span>{localize('Contract')}</span>
                        <span>{localize('Stake')}</span>
                        <span>{localize('P/L')}</span>
                    </div>
                    <TradeList key={trade_journal.selected_day} trades={trades} />
                </>
            ) : (
                <DayEmpty />
            )}
            {trades.length > 0 && <DayMore />}
            <DayJournal />
        </aside>
    );
});

// ── The journal window ──

/** Seconds left until `until` (ms), ticking while there are some. */
const useSecondsLeft = (until: number) => {
    const [, tick] = React.useState(0);
    React.useEffect(() => {
        if (!until) return undefined;
        const timer = setInterval(() => tick(n => n + 1), 1000);
        return () => clearInterval(timer);
    }, [until]);
    return until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0;
};

const Status = observer(() => {
    const seconds_left = useSecondsLeft(trade_journal.wait_until);
    if (trade_journal.error) {
        return (
            <div className='trade-journal__error' role='alert'>
                <span>
                    {trade_journal.error_code === 'RateLimit'
                        ? localize(
                              'Deriv is limiting how often trade history can be loaded. Wait a minute, then try again.'
                          )
                        : trade_journal.error}
                </span>
                <button type='button' onClick={trade_journal.retry}>
                    {localize('Try again')}
                </button>
            </div>
        );
    }
    const { entry } = trade_journal;
    let text = '';
    if (trade_journal.wait_until) {
        text =
            trade_journal.wait_reason === 'connection'
                ? localize('Connection lost · trying again in {{seconds}} s', { seconds: seconds_left })
                : localize('Deriv asked to slow down · continuing in {{seconds}} s', { seconds: seconds_left });
    } else if (trade_journal.is_month_loading) {
        const read = entry?.trades.length ?? 0;
        text =
            read >= PAGE_SIZE
                ? localize('Loading… {{count}} trades so far', { count: count(read) })
                : localize('Loading your trades…');
    } else if (trade_journal.is_loading) {
        text = localize('Loading…');
    } else if (entry?.checked_at) {
        text = localize('Updated {{time}}', {
            time: new Date(entry.checked_at * 1000).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
            }),
        });
    }
    return (
        <span
            className={classNames('trade-journal__status', {
                'trade-journal__status--busy': trade_journal.is_loading || !!trade_journal.wait_until,
            })}
            role='status'
        >
            {text}
        </span>
    );
});

/** When a month has more trades than one read: how far back it is loaded, and a button for the next batch. */
const MonthNotice = observer(() => {
    const { entry } = trade_journal;
    if (!entry || entry.complete || trade_journal.is_month_loading || !trade_journal.unread_days) return null;
    return (
        <div className='trade-journal__notice' role='note'>
            <span>
                {localize(
                    'This month has a lot of trades: loaded from {{date}} onwards ({{count}} trades). The month’s figures cover those days; tap an earlier day to load just that day.',
                    {
                        date: new Date(entry.covered_from * 1000).toLocaleString([], {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                        }),
                        count: count(entry.trades.length),
                    }
                )}
            </span>
            {trade_journal.can_load_more && (
                <button type='button' className='trade-journal__more-button' onClick={trade_journal.loadMore}>
                    {localize('Load more')}
                </button>
            )}
        </div>
    );
});

const JournalWindow = observer(({ is_virtual }: { is_virtual: boolean }) => {
    const { transactions } = useStore() ?? {};
    const trade_count = transactions?.transactions?.length ?? 0;
    const sheet_ref = React.useRef<HTMLElement | null>(null);

    // Closes on Escape; the page behind doesn't scroll while the journal is open.
    React.useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') trade_journal.close();
        };
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        sheet_ref.current?.focus();
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = overflow;
        };
    }, []);

    // A bot trade that just finished shows up without pressing Refresh (once Deriv has it in the profit table).
    // Not on opening: opening already loads.
    const seen_count = React.useRef(trade_count);
    React.useEffect(() => {
        if (trade_count === seen_count.current) return undefined;
        seen_count.current = trade_count;
        const timer = setTimeout(trade_journal.onTradesClosed, 2500);
        return () => clearTimeout(timer);
    }, [trade_count]);

    return (
        <div className='trade-journal'>
            <div className='trade-journal__backdrop' onClick={trade_journal.close} />
            <section
                ref={sheet_ref}
                className='trade-journal__sheet'
                role='dialog'
                aria-modal='true'
                aria-label={localize('Trade journal')}
                tabIndex={-1}
            >
                <header className='trade-journal__top'>
                    <span className='trade-journal__brand'>
                        <span className='trade-journal__brand-icon'>
                            <CalendarIcon size={20} />
                        </span>
                        <span>
                            <h2>{localize('Trade journal')}</h2>
                            <span className='trade-journal__account'>
                                {is_virtual ? localize('Demo') : localize('Real')} · {trade_journal.currency} ·{' '}
                                {localize('times in {{zone}}', { zone: timeZoneLabel() })}
                            </span>
                        </span>
                    </span>
                    <span className='trade-journal__top-actions'>
                        <button
                            type='button'
                            className={classNames('trade-journal__icon-button', {
                                'trade-journal__icon-button--spinning': trade_journal.is_loading,
                            })}
                            aria-label={localize('Refresh')}
                            disabled={trade_journal.is_loading}
                            onClick={trade_journal.refresh}
                        >
                            <RefreshIcon />
                        </button>
                        <button
                            type='button'
                            className='trade-journal__icon-button'
                            aria-label={localize('Close')}
                            onClick={trade_journal.close}
                        >
                            <CloseIcon />
                        </button>
                    </span>
                </header>
                <div className='trade-journal__body'>
                    <div className='trade-journal__toolbar'>
                        <div className='trade-journal__month-nav'>
                            <button
                                type='button'
                                className='trade-journal__icon-button'
                                aria-label={localize('Previous month')}
                                onClick={() => trade_journal.shiftMonth(-1)}
                            >
                                <Chevron left />
                            </button>
                            <h3>{monthTitle(trade_journal.year, trade_journal.month)}</h3>
                            <button
                                type='button'
                                className='trade-journal__icon-button'
                                aria-label={localize('Next month')}
                                onClick={() => trade_journal.shiftMonth(1)}
                            >
                                <Chevron />
                            </button>
                            <button type='button' className='trade-journal__today' onClick={trade_journal.goToToday}>
                                {localize('Today')}
                            </button>
                        </div>
                        <Status />
                    </div>
                    <MonthNotice />
                    <MonthKpis stats={trade_journal.month_stats} currency={trade_journal.currency} />
                    <div className='trade-journal__main'>
                        <Calendar />
                        <DayPanel />
                    </div>
                </div>
            </section>
        </div>
    );
});

/** The header's calendar icon: opens the journal of the account logged in. */
const TradeJournal = observer(({ logged_in }: { logged_in: boolean }) => {
    const { client } = useStore() ?? {};
    const loginid = client?.loginid ?? '';
    const currency = client?.currency ?? '';

    // Switching account (Demo / Real) while it is open shows that account's trades and notes.
    React.useEffect(() => {
        if (!trade_journal.is_open || !loginid) return;
        if (loginid !== trade_journal.account_id) {
            trade_journal.setAccount(loginid, currency);
            trade_journal.load();
        }
    }, [loginid, currency]);

    React.useEffect(() => {
        if (!logged_in) trade_journal.close();
    }, [logged_in]);

    if (!logged_in) return null;
    return (
        <>
            <button
                type='button'
                className={classNames('trade-journal-button', {
                    'trade-journal-button--active': trade_journal.is_open,
                })}
                aria-label={localize('Trade journal')}
                title={localize('Trade journal')}
                aria-expanded={trade_journal.is_open}
                data-testid='dt_trade_journal_button'
                onClick={() => (trade_journal.is_open ? trade_journal.close() : trade_journal.open(loginid, currency))}
            >
                <CalendarIcon />
            </button>
            {trade_journal.is_open && createPortal(<JournalWindow is_virtual={!!client?.is_virtual} />, document.body)}
        </>
    );
});

export default TradeJournal;
