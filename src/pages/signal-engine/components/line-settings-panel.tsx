import React from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import {
    LINE_SETTING_LIMITS,
    TGravitonSettings,
    TPulseSettings,
    TSettingLimit,
} from '@/utils/signal-engine/line-settings';
import { localize } from '@deriv-com/translations';
import './line-settings-panel.scss';

// The ⚙ panel on the Signal Engine chart: Graviton's and Pulse's settings, whether each is drawn, and whether the
// Smart engine picks the two periods per market. Every change redraws the lines at once and is kept on this device.

type TSliderProps = {
    id: string;
    label: string;
    hint: string;
    value: number;
    limit: TSettingLimit;
    disabled?: boolean;
    format?: (value: number) => string;
    onChange: (value: number) => void;
};

const Slider = ({ id, label, hint, value, limit, disabled, format = String, onChange }: TSliderProps) => (
    <div className={`line-settings__row${disabled ? ' line-settings__row--disabled' : ''}`}>
        <div className='line-settings__label'>
            <label htmlFor={id}>{label}</label>
            <output className='line-settings__value' htmlFor={id}>
                {format(value)}
            </output>
        </div>
        <input
            id={id}
            className='line-settings__slider'
            type='range'
            min={limit.min}
            max={limit.max}
            step={limit.step}
            value={value}
            disabled={disabled}
            onChange={e => onChange(Number(e.target.value))}
        />
        <span className='line-settings__hint'>{hint}</span>
    </div>
);

const GRAVITON_FIELDS: { key: keyof TGravitonSettings; label: string; hint: string; tuned?: boolean }[] = [
    {
        key: 'slow',
        label: localize('Slow period'),
        hint: localize('How slowly it follows the price when the price is rough. Higher is slower.'),
        tuned: true,
    },
    {
        key: 'fast',
        label: localize('Fast period'),
        hint: localize('How quickly it follows the price when the price moves cleanly. Lower is faster.'),
    },
    {
        key: 'smoothing',
        label: localize('Smoothing'),
        hint: localize('Lower is smoother but later; higher follows the price more tightly.'),
    },
    {
        key: 'fractal_window',
        label: localize('Roughness window'),
        hint: localize('Candles used to judge how rough the price is.'),
    },
];

const PULSE_FIELDS: { key: keyof TPulseSettings; label: string; hint: string; tuned?: boolean }[] = [
    {
        key: 'period',
        label: localize('Period'),
        hint: localize('Candles it averages. Higher is slower and smoother.'),
        tuned: true,
    },
    {
        key: 'smoothing',
        label: localize('Smoothing'),
        hint: localize('A second average over the line. Higher is smoother but later.'),
    },
    {
        key: 'momentum',
        label: localize('Momentum'),
        hint: localize('Candles of slope that push the line ahead of the price.'),
    },
    {
        key: 'lead',
        label: localize('Lead limit'),
        hint: localize('How far ahead momentum can push it, in ATRs. 0 turns the lead off.'),
    },
];

const LineSettingsPanel = observer(({ onClose }: { onClose: () => void }) => {
    const { signal_engine } = useStore();
    const {
        line_settings,
        smart_tuning,
        indicator_visibility,
        setLineAuto,
        updateGravitonSetting,
        updatePulseSetting,
        resetLineSettings,
        toggleIndicator,
    } = signal_engine;
    const { auto, graviton, pulse } = line_settings;
    const panel_ref = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
        panel_ref.current?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    // In auto mode the slider shows the period the Smart engine picked (the trader's own until it has one).
    const tunedValue = (own: number, picked: number | undefined) => (auto ? (picked ?? own) : own);
    const tunedHint = (hint: string) => (auto ? localize('Smart auto-tune picks this for each market.') : hint);
    const decimals = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0$/, ''));

    return (
        <div
            ref={panel_ref}
            className='line-settings'
            role='dialog'
            aria-label={localize('Graviton and Pulse settings')}
            tabIndex={-1}
        >
            <div className='line-settings__header'>
                <strong>{localize('Graviton & Pulse settings')}</strong>
                <button
                    type='button'
                    className='line-settings__close'
                    aria-label={localize('Close settings')}
                    onClick={onClose}
                >
                    ×
                </button>
            </div>

            <label className='line-settings__check line-settings__check--auto'>
                <input type='checkbox' checked={auto} onChange={e => setLineAuto(e.target.checked)} />
                <span>
                    <strong>{localize('Smart auto-tune')}</strong>
                    <span className='line-settings__hint'>
                        {auto
                            ? localize('Picks the Graviton slow period and the Pulse period that worked best here.')
                            : localize('Off: the lines use your periods on every market.')}
                    </span>
                </span>
            </label>

            <fieldset className='line-settings__group line-settings__group--graviton'>
                <legend>
                    <label className='line-settings__check'>
                        <input
                            type='checkbox'
                            checked={indicator_visibility.graviton}
                            onChange={() => toggleIndicator('graviton')}
                            aria-label={localize('Show Graviton')}
                        />
                        <span>GRAVITON</span>
                    </label>
                </legend>
                {GRAVITON_FIELDS.map(({ key, label, hint, tuned }) => (
                    <Slider
                        key={key}
                        id={`line-settings-graviton-${key}`}
                        label={label}
                        hint={tuned ? tunedHint(hint) : hint}
                        value={tuned ? tunedValue(graviton[key], smart_tuning?.config.graviton_max) : graviton[key]}
                        limit={LINE_SETTING_LIMITS.graviton[key]}
                        disabled={tuned && auto}
                        format={decimals}
                        onChange={value => updateGravitonSetting(key, value)}
                    />
                ))}
            </fieldset>

            <fieldset className='line-settings__group line-settings__group--pulse'>
                <legend>
                    <label className='line-settings__check'>
                        <input
                            type='checkbox'
                            checked={indicator_visibility.pulse}
                            onChange={() => toggleIndicator('pulse')}
                            aria-label={localize('Show Pulse')}
                        />
                        <span>PULSE</span>
                    </label>
                </legend>
                {PULSE_FIELDS.map(({ key, label, hint, tuned }) => (
                    <Slider
                        key={key}
                        id={`line-settings-pulse-${key}`}
                        label={label}
                        hint={tuned ? tunedHint(hint) : hint}
                        value={tuned ? tunedValue(pulse[key], smart_tuning?.config.pulse_period) : pulse[key]}
                        limit={LINE_SETTING_LIMITS.pulse[key]}
                        disabled={tuned && auto}
                        format={key === 'lead' ? value => `${decimals(value)} ATR` : decimals}
                        onChange={value => updatePulseSetting(key, value)}
                    />
                ))}
            </fieldset>

            <button type='button' className='line-settings__reset' onClick={resetLineSettings}>
                {localize('Reset to defaults')}
            </button>
        </div>
    );
});

export default LineSettingsPanel;
