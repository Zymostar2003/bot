import React from 'react';
import classNames from 'classnames';
import { forecastAccuracy, GROUP_NAME, GROUPS, shiftSummary, toCsv } from '@/utils/agent-db/analysis';
import type { TickRecorder } from '@/utils/agent-db/recorder';
import { MAX_ROWS } from '@/utils/agent-db/store';
import { Localize, localize } from '@deriv-com/translations';

// The tick database for this asset: how many rows are stored, how the AI node's future
// probabilities have turned out, how much each rolling window is shifting, the latest rows, and
// a CSV export of everything.

type TDataPanelProps = {
    recorder: TickRecorder | null;
    symbol_name: string;
    /** Changes on every tick, to refresh the figures. */
    tick_seq: number;
    onClose: () => void;
};

const pct = (n: number) => `${n.toFixed(1)}%`;
// mm:ss is enough to tell the rows apart and keeps them narrow on phones.
const timeOf = (epoch: number) => new Date(epoch * 1000).toISOString().slice(14, 19);

const DataPanel = ({ recorder, symbol_name, tick_seq, onClose }: TDataPanelProps) => {
    const [stored, setStored] = React.useState<number | null>(null);
    const [confirm_clear, setConfirmClear] = React.useState(false);
    const [is_exporting, setExporting] = React.useState(false);

    // Count the stored rows now and then, not on every tick.
    React.useEffect(() => {
        if (!recorder || (tick_seq % 10 !== 0 && stored !== null)) return;
        let live = true;
        recorder.count().then(n => live && setStored(n));
        return () => {
            live = false;
        };
    }, [recorder, tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps

    const recent = recorder?.recent ?? [];
    const accuracy = React.useMemo(() => forecastAccuracy(recent), [recent, tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps
    const shifts = React.useMemo(() => shiftSummary(recent.slice(0, 100)), [recent, tick_seq]); // eslint-disable-line react-hooks/exhaustive-deps
    const latest = recent.slice(0, 6);

    const exportCsv = async () => {
        if (!recorder || is_exporting) return;
        setExporting(true);
        try {
            const rows = await recorder.rows(MAX_ROWS);
            const blob = new Blob([toCsv([...rows].reverse())], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `agent-${recorder.symbol}-${new Date().toISOString().slice(0, 10)}.csv`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } finally {
            setExporting(false);
        }
    };

    const clear = async () => {
        if (!recorder) return;
        if (!confirm_clear) return setConfirmClear(true);
        setConfirmClear(false);
        await recorder.clear();
        setStored(0);
    };

    return (
        <div
            className='agent-av agent-data'
            role='dialog'
            aria-label={localize('Agent database')}
            data-testid='dt_agent_data'
        >
            <div className='agent-av__head'>
                <span className='agent-av__live' aria-hidden='true' />
                <b className='agent-av__title'>
                    <Localize i18n_default_text='Database' />
                </b>
                <span className='agent-av__sub' data-testid='dt_agent_data_count'>
                    <Localize
                        i18n_default_text='{{symbol}} · {{rows}} ticks stored · {{where}}'
                        values={{
                            symbol: symbol_name,
                            rows: stored ?? recent.length,
                            where:
                                recorder?.kind === 'indexeddb'
                                    ? localize('on this device')
                                    : localize('this visit only'),
                        }}
                    />
                </span>
                <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                    ✕
                </button>
            </div>

            {!recent.length ? (
                <p className='agent-av__note'>
                    <Localize i18n_default_text='Recording starts once the AI node has 1000 ticks. Every tick then saves each window’s shares and shifts, which side leads, the call and its probability, and whether it won.' />
                </p>
            ) : (
                <>
                    <table className='agent-data__table' data-testid='dt_agent_data_accuracy'>
                        <caption>
                            <Localize i18n_default_text='Future probability vs what happened' />
                        </caption>
                        <thead>
                            <tr>
                                <th />
                                <th>
                                    <Localize i18n_default_text='Ticks' />
                                </th>
                                <th>
                                    <Localize i18n_default_text='Said' />
                                </th>
                                <th>
                                    <Localize i18n_default_text='Won' />
                                </th>
                                <th>
                                    <Localize i18n_default_text='Fair' />
                                </th>
                                <th>
                                    <Localize i18n_default_text='Ready' />
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {GROUPS.map(g => {
                                const a = accuracy[g];
                                return (
                                    <tr key={g}>
                                        <th>{GROUP_NAME[g]}</th>
                                        <td>{a.all.n}</td>
                                        <td>{a.all.n ? pct(a.all.predicted) : '–'}</td>
                                        <td
                                            className={classNames({
                                                'agent-data__good': a.all.n >= 50 && a.all.actual > a.all.fair + 2,
                                                'agent-data__bad': a.all.n >= 50 && a.all.actual < a.all.fair - 2,
                                            })}
                                        >
                                            {a.all.n ? pct(a.all.actual) : '–'}
                                        </td>
                                        <td>{a.all.n ? pct(a.all.fair) : '–'}</td>
                                        <td title={localize('Ready calls: how many, and how often they won')}>
                                            {a.ready.n ? `${a.ready.n}·${a.ready.actual.toFixed(0)}%` : '–'}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>

                    <div className='agent-data__shifts' aria-label={localize('Share shifts, last 100 ticks')}>
                        {shifts.map(s => (
                            <span
                                key={s.window}
                                title={localize('Average share move per tick, and the digit that moved most')}
                            >
                                <b>{s.window}</b> ±{s.avg_abs.toFixed(2)} · {s.mover}
                                {s.moved >= 0 ? '▲' : '▼'}
                                {Math.abs(s.moved).toFixed(1)}
                            </span>
                        ))}
                    </div>

                    <ul className='agent-data__rows' data-testid='dt_agent_data_rows'>
                        {latest.map(r => (
                            <li key={r.id}>
                                <span className='agent-data__time'>{timeOf(r.epoch)}</span>
                                <b className='agent-data__digit'>{r.digit}</b>
                                {GROUPS.map(g => {
                                    const row = r.groups[g];
                                    if (!row) return null;
                                    return (
                                        <span
                                            key={g}
                                            className={classNames('agent-data__call', {
                                                'agent-data__call--won': row.won === true,
                                                'agent-data__call--lost': row.won === false,
                                                'agent-data__call--ready': row.level === 'ready',
                                            })}
                                            title={`${GROUP_NAME[g]}: ${row.call} ${row.chance}% (fair ${row.fair}%) · ${row.mode} · lead ${row.lead} +${row.lead_edge}pp, ${row.phase}`}
                                        >
                                            {row.call} {row.chance.toFixed(0)}
                                            {row.won === undefined ? '' : row.won ? ' ✓' : ' ✕'}
                                        </span>
                                    );
                                })}
                            </li>
                        ))}
                    </ul>
                </>
            )}

            <div className='agent-data__actions'>
                <button type='button' onClick={exportCsv} disabled={!recorder || is_exporting}>
                    <Localize i18n_default_text='Export CSV' />
                </button>
                <button
                    type='button'
                    className={classNames({ 'agent-data__danger': confirm_clear })}
                    onClick={clear}
                    onBlur={() => setConfirmClear(false)}
                    disabled={!recorder}
                >
                    {confirm_clear ? (
                        <Localize i18n_default_text='Tap again to clear' />
                    ) : (
                        <Localize i18n_default_text='Clear this asset' />
                    )}
                </button>
            </div>
        </div>
    );
};

export default DataPanel;
