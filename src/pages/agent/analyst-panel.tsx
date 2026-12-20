import React from 'react';
import classNames from 'classnames';
import { SHIFT_WINDOW } from '@/utils/digit-framework/analysis';
import type { TMarketReport, TMarketResult } from '@/utils/digit-framework/market-report';
import { SIGNAL_SCORE, stageDetails } from '@/utils/digit-framework/scanner';
import {
    ANALYST_STEPS,
    pullbackTarget,
    SequentialAnalyst,
    TAnalystState,
    TAnalystStep,
    VALIDATION_PASSES,
} from '@/utils/sequential-analysis/analyst';
import {
    PATTERN_NAME,
    pullbackPlan,
    pullbackProgress,
    SEQ_WINDOWS,
    SIGNAL_CONFIDENCE,
    TSeqCandidate,
    TSeqResult,
} from '@/utils/sequential-analysis/engine';
import { Localize, localize } from '@deriv-com/translations';

export const useAnalyst = (analyst: SequentialAnalyst) => React.useSyncExternalStore(analyst.subscribe, analyst.get);

/** Short pick for badges: "EVEN", "ODD", "O3", "U6", "M4", "D7", "RISE", "FALL". */
export const shortLabel = (c: Pick<TSeqCandidate, 'contract' | 'barrier'>) => {
    if (c.contract === 'CALL') return 'RISE';
    if (c.contract === 'PUT') return 'FALL';
    if (c.barrier === null) return c.contract === 'DIGITEVEN' ? 'EVEN' : 'ODD';
    return `${c.contract.charAt(5)}${c.barrier}`;
};

export const signalTone = (c: Pick<TSeqCandidate, 'contract'> | null) => {
    if (!c) return undefined;
    if (c.contract === 'DIGITEVEN' || c.contract === 'CALL') return 'even';
    if (c.contract === 'DIGITODD' || c.contract === 'PUT') return 'odd';
    return 'ai';
};

type TStepId = TAnalystStep | 'pullback' | 'entry';

// The framework's stages for digit picks; Rise/Fall keeps the sequential engine's names for the same slots.
const STEP_TITLE: Record<TStepId, () => string> = {
    distribution: () => localize('Digit distribution'),
    balance: () => localize('Balance (z-scores)'),
    shift: () => localize('Shift & momentum'),
    hotcold: () => localize('Hot/cold & entropy'),
    confluence: () => localize('Confluence score'),
    validation: () => localize('Signal validation'),
    pullback: () => localize('Pullback confirmation'),
    entry: () => localize('Entry window'),
};
const RISE_FALL_TITLE: Partial<Record<TStepId, () => string>> = {
    distribution: () => localize('Distribution analysis'),
    shift: () => localize('Inter-window momentum'),
    hotcold: () => localize('Correlation analysis'),
    confluence: () => localize('Pattern recognition'),
};
const stepTitle = (id: TStepId, lead?: TMarketResult) => (lead?.seq && RISE_FALL_TITLE[id]?.()) || STEP_TITLE[id]();

const pp = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;

/** Rise/Fall: what the sequential engine found at each slot. */
const riseFallDetail = (step: Exclude<TAnalystStep, 'validation'>, r: TSeqResult): string => {
    switch (step) {
        case 'distribution':
            return localize('{{label}}: {{shares}} (fair {{fair}}%)', {
                label: r.label,
                shares: SEQ_WINDOWS.map((w, i) => `${w}: ${r.shares[i].toFixed(1)}%`).join(' · '),
                fair: Math.round(r.fair * 100),
            });
        case 'balance':
            return localize('z by window: {{z}}', {
                z: SEQ_WINDOWS.map((w, i) => `${w} ${pp(r.z[i])}`).join(' · '),
            });
        case 'shift':
            return localize('{{label}} shift window to window: {{deltas}} pp. {{rising}} of {{total}} rising', {
                label: r.label,
                deltas: r.deltas.map(pp).join(' · '),
                rising: r.rising_steps,
                total: r.deltas.length,
            });
        case 'hotcold':
            return localize(
                'Above fair in {{edge}}/{{total}} windows · edge vs recency r = {{r}} · long-window edge {{long}} pp · recent edge {{recent}} pp',
                {
                    edge: r.edge_windows,
                    total: SEQ_WINDOWS.length,
                    r: r.correlation.toFixed(2),
                    long: pp(r.long_edge),
                    recent: pp(r.recent_edge),
                }
            );
        default:
            return localize('{{pattern}} on {{label}} · confidence {{confidence}}% (signal at {{min}}%)', {
                pattern: PATTERN_NAME[r.pattern],
                label: r.label,
                confidence: r.confidence,
                min: SIGNAL_CONFIDENCE,
            });
    }
};

/** What a finished step found, for the outcome the pass ranks first. */
const stepDetail = (step: TAnalystStep, state: TAnalystState, lead: TMarketResult, report: TMarketReport): string => {
    if (step === 'validation') {
        if (state.validating)
            return localize('{{label}} passed {{n}}/{{total}}. Confirming on the next pass', {
                label: state.validating.label,
                n: state.validating.passes,
                total: VALIDATION_PASSES,
            });
        if (state.signal)
            return localize('{{label}} confirmed on {{total}} passes in a row', {
                label: state.signal.label,
                total: VALIDATION_PASSES,
            });
        return lead.frame
            ? localize(
                  'No pick meets the Signal rule yet (score ≥ {{score}}, z over its family bar, last {{window}} not against it). Rescanning',
                  { score: SIGNAL_SCORE, window: SHIFT_WINDOW }
              )
            : localize('No outcome meets every criterion yet. Rescanning');
    }
    if (lead.frame && report.features && report.composite)
        return stageDetails(lead.frame, report.features, report.composite)[step];
    return lead.seq ? riseFallDetail(step, lead.seq) : '';
};

type TStepRow = { id: string; title: string; detail: string; status: 'done' | 'running' | 'pending' };

const buildSteps = (state: TAnalystState): TStepRow[] => {
    const { report, step, phase, signal, pullback } = state;
    // Once a signal is confirmed the steps describe it, even if another outcome now ranks first.
    const lead = (signal && report?.ranked.find(r => r.label === signal.label)) || report?.ranked[0];
    const rows: TStepRow[] = ANALYST_STEPS.map((id, i) => {
        const status = phase !== 'analysing' || i < step ? 'done' : i === step ? 'running' : 'pending';
        return {
            id,
            title: stepTitle(id, lead),
            detail: status === 'done' && lead && report ? stepDetail(id, state, lead, report) : '',
            status,
        };
    });
    if (signal) {
        rows.push({
            id: 'pullback',
            title: STEP_TITLE.pullback(),
            detail:
                phase === 'pullback'
                    ? localize('{{plan}}. Now: {{now}} ({{waited}} ticks watched)', {
                          plan: pullbackPlan(signal),
                          now: pullbackProgress(signal, pullback),
                          waited: pullback.waited,
                      })
                    : pullbackTarget(signal)
                      ? localize('Done: {{plan}}', { plan: pullbackPlan(signal) })
                      : localize('Not needed for Matches/Differs'),
            status: phase === 'pullback' ? 'running' : 'done',
        });
        if (phase === 'ready')
            rows.push({
                id: 'entry',
                title: STEP_TITLE.entry(),
                detail: localize('Enter {{label}} now · open for {{n}} more ticks', {
                    label: signal.label,
                    n: state.ready_left,
                }),
                status: 'running',
            });
    }
    return rows;
};

/** One line on what the analyst is doing now. */
export const phaseLine = (state: TAnalystState) => {
    const { phase, signal, samples, step } = state;
    if (phase === 'warming')
        return localize('Collecting ticks: {{n}} / {{total}}', {
            n: Math.min(samples, SEQ_WINDOWS[0]),
            total: SEQ_WINDOWS[0],
        });
    if (phase === 'ready' && signal)
        return localize('Entry ready: {{label}} · confidence {{confidence}}% · {{n}} ticks left', {
            label: signal.label,
            confidence: signal.confidence,
            n: state.ready_left,
        });
    if (phase === 'pullback' && signal)
        return localize('{{label}} signal confirmed. Double pullback · {{now}}', {
            label: signal.label,
            now: pullbackProgress(signal, state.pullback),
        });
    const running = ANALYST_STEPS[Math.min(step, ANALYST_STEPS.length - 1)];
    return step < ANALYST_STEPS.length
        ? localize('Pass {{cycle}} · {{step}}…', {
              cycle: state.cycle,
              step: stepTitle(running, state.report?.ranked[0]),
          })
        : localize('Pass {{cycle}} complete · {{result}}', {
              cycle: state.cycle,
              result: state.validating
                  ? localize('{{label}} validating {{n}}/{{total}}', {
                        label: state.validating.label,
                        n: state.validating.passes,
                        total: VALIDATION_PASSES,
                    })
                  : state.last_end === 'expired'
                    ? localize('last entry window closed, rescanning')
                    : state.last_end === 'invalidated'
                      ? localize('last signal lost its edge, rescanning')
                      : state.last_end === 'timeout'
                        ? localize('no pullback came, rescanning')
                        : localize('no qualified signal, rescanning'),
          });
};

type TAnalystPanelProps = {
    state: TAnalystState;
    can_trade: boolean;
    onClose: () => void;
    actions: React.ReactNode;
};

/** The analyst's working: each step of the current pass and what it found, then the outcomes it ranked. */
export const AnalystPanel = ({ state, can_trade, onClose, actions }: TAnalystPanelProps) => {
    const steps = buildSteps(state);
    const top = state.report?.ranked.slice(0, 5) ?? [];
    return (
        <div
            className='agent-av agent-analyst'
            role='dialog'
            aria-label={localize('Market analyst')}
            data-testid='dt_agent_analyst'
        >
            <div className='agent-av__head'>
                <span className='agent-av__live' aria-hidden='true' />
                <b className='agent-av__title'>
                    <Localize i18n_default_text='Market analyst' />
                </b>
                <span className='agent-av__sub'>
                    {state.phase === 'warming' ? phaseLine(state) : localize('Pass {{cycle}}', { cycle: state.cycle })}
                </span>
                <button type='button' className='agent-av__close' aria-label={localize('Close')} onClick={onClose}>
                    ✕
                </button>
            </div>
            {state.phase !== 'warming' && (
                <ol className='agent-analyst__steps'>
                    {steps.map((s, i) => (
                        <li key={s.id} className={`agent-analyst__step agent-analyst__step--${s.status}`}>
                            <span className='agent-analyst__num'>{s.status === 'done' ? '✓' : i + 1}</span>
                            <span className='agent-analyst__text'>
                                <b>{s.title}</b>
                                {s.status === 'running' && !s.detail && <em>{localize('Analysing…')}</em>}
                                {s.detail && <span>{s.detail}</span>}
                            </span>
                        </li>
                    ))}
                </ol>
            )}
            {top.length > 0 && (
                <table className='agent-analyst__table'>
                    <thead>
                        <tr>
                            <th>{localize('Outcome')}</th>
                            <th>{localize('Long')}</th>
                            <th>{localize('Last {{n}}', { n: SHIFT_WINDOW })}</th>
                            <th>{localize('z')}</th>
                            <th>{localize('Conf.')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {top.map(r => (
                            <tr key={r.label} className={classNames({ 'agent-analyst__pass': r.passes })}>
                                <td>{r.label}</td>
                                <td>{r.long_pct.toFixed(1)}%</td>
                                <td>{r.short_pct.toFixed(1)}%</td>
                                <td>{pp(r.z)}</td>
                                <td>{r.confidence}%</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {can_trade ? (
                actions
            ) : (
                <p className='agent-av__note'>
                    <Localize i18n_default_text='Deriv offers no digit contracts on this market.' />
                </p>
            )}
            <p className='agent-analyst__record'>
                <Localize
                    i18n_default_text='Entry accuracy this session (digits: next tick; Rise/Fall: entry price vs the price {{ticks}} ticks later): {{wins}}–{{losses}}'
                    values={{ wins: state.record.wins, losses: state.record.losses, ticks: state.rise_fall_ticks }}
                />
            </p>
        </div>
    );
};
