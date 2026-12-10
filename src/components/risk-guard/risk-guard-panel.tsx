import React from 'react';
import { observer } from 'mobx-react-lite';
import ReactDOM from 'react-dom';
import { useStore } from '@/hooks/useStore';
import { TRiskGuardSettings } from '@/utils/risk-guard';
import { risk_guard } from './risk-guard-state';
import { useRiskGuardStatus } from './use-risk-guard-status';
import './risk-guard.scss';

type TNumberKey = Exclude<keyof TRiskGuardSettings, 'enabled'>;

const FIELDS: { key: TNumberKey; label: string; hint: string; step: number }[] = [
    { key: 'stop_loss', label: 'Stop loss', hint: 'Stop when the run is down this much', step: 0.5 },
    { key: 'take_profit', label: 'Take profit', hint: 'Stop when the run is up this much', step: 0.5 },
    { key: 'max_consecutive_losses', label: 'Losses in a row', hint: 'Stop after this many losses in a row', step: 1 },
    { key: 'max_trades', label: 'Trades per run', hint: 'Stop after this many trades', step: 1 },
    { key: 'max_stake', label: 'Max stake', hint: 'Stop if a trade is bought above this stake', step: 0.5 },
];

type TRiskGuardPanelProps = { anchor: { top: number; left: number }; onClose: () => void };

// Floating Risk guard settings, opened from the Bot Builder toolbar.
const RiskGuardPanel = observer(({ anchor, onClose }: TRiskGuardPanelProps) => {
    const { run_panel, client } = useStore();
    const { settings } = risk_guard;
    const status = useRiskGuardStatus();
    const currency = client?.currency || '';

    return ReactDOM.createPortal(
        <div
            className='risk-guard-panel'
            style={{ top: anchor.top, left: anchor.left }}
            role='dialog'
            aria-label='Risk guard'
        >
            <div className='risk-guard-panel__header'>
                <span className='risk-guard-panel__title'>Risk guard</span>
                <button
                    type='button'
                    className={`risk-guard-panel__switch${settings.enabled ? ' risk-guard-panel__switch--on' : ''}`}
                    aria-pressed={settings.enabled}
                    onClick={() => risk_guard.update({ enabled: !settings.enabled })}
                >
                    {settings.enabled ? 'ON' : 'OFF'}
                </button>
                <button type='button' className='risk-guard-panel__close' aria-label='Close' onClick={onClose}>
                    <svg width='14' height='14' viewBox='0 0 14 14' aria-hidden='true'>
                        <path
                            d='M2 2 L12 12 M12 2 L2 12'
                            stroke='currentColor'
                            strokeWidth='2.2'
                            strokeLinecap='round'
                        />
                    </svg>
                </button>
            </div>
            <div className='risk-guard-panel__fields'>
                {FIELDS.map(field => (
                    <label key={field.key} className='risk-guard-panel__field'>
                        <span className='risk-guard-panel__label'>
                            {field.label}
                            {field.step < 1 && currency ? ` (${currency})` : ''}
                        </span>
                        <input
                            type='number'
                            inputMode='decimal'
                            min={0}
                            step={field.step}
                            value={settings[field.key]}
                            aria-label={field.label}
                            onChange={e => risk_guard.update({ [field.key]: Math.max(0, Number(e.target.value) || 0) })}
                        />
                        <span className='risk-guard-panel__hint'>{field.hint}</span>
                    </label>
                ))}
            </div>
            <div className='risk-guard-panel__status'>
                {run_panel.is_running ? 'This run' : 'Last run'}: P/L{' '}
                <strong className={status.session_profit >= 0 ? 'risk-guard-panel__up' : 'risk-guard-panel__down'}>
                    {status.session_profit >= 0 ? '+' : ''}
                    {status.session_profit.toFixed(2)}
                </strong>{' '}
                · {status.trades} trades · {status.consecutive_losses} losses in a row · largest stake{' '}
                {status.largest_stake.toFixed(2)}
            </div>
            <div className='risk-guard-panel__note'>
                0 turns a limit off. The bot stops right after the trade that crosses a limit, so a run can end up to
                one stake past the stop loss. Applies to every bot you run here, on top of the bot&apos;s own settings.
            </div>
        </div>,
        document.body
    );
});

export default RiskGuardPanel;
