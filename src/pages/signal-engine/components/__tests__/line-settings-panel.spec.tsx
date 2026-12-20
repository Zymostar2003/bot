import { observable, runInAction } from 'mobx';
import { DEFAULT_LINE_SETTINGS } from '@/utils/signal-engine/line-settings';
import { fireEvent, render, screen } from '@testing-library/react';
import LineSettingsPanel from '../line-settings-panel';

const store = {
    signal_engine: observable(
        {
            line_settings: DEFAULT_LINE_SETTINGS,
            smart_tuning: { config: { pulse_period: 14, graviton_max: 55 } },
            indicator_visibility: { graviton: true, pulse: false },
            setLineAuto: jest.fn(),
            updateGravitonSetting: jest.fn(),
            updatePulseSetting: jest.fn(),
            resetLineSettings: jest.fn(),
            toggleIndicator: jest.fn(),
        },
        {
            // The store's actions as plain mocks, so the calls can be checked.
            setLineAuto: false,
            updateGravitonSetting: false,
            updatePulseSetting: false,
            resetLineSettings: false,
            toggleIndicator: false,
        }
    ),
};
jest.mock('@/hooks/useStore', () => ({ useStore: () => store }));

const engine = store.signal_engine;

describe('LineSettingsPanel', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        runInAction(() => {
            engine.line_settings = DEFAULT_LINE_SETTINGS;
        });
    });

    it('shows the Smart picks for the two periods while auto-tune is on, and the rest as set', () => {
        render(<LineSettingsPanel onClose={jest.fn()} />);
        const slow = screen.getByLabelText(/Slow period/) as HTMLInputElement;
        const period = screen.getByLabelText(/^Period/) as HTMLInputElement;
        expect(slow).toBeDisabled();
        expect(slow.value).toBe('55');
        expect(period).toBeDisabled();
        expect(period.value).toBe('14');
        expect(screen.getByLabelText(/Fast period/)).toBeEnabled();
        expect(screen.getByLabelText(/Lead limit/)).toHaveValue('0.5');
        expect(screen.getByText('0.5 ATR')).toBeInTheDocument();
        expect(screen.getByRole('checkbox', { name: 'Show Graviton' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Show Pulse' })).not.toBeChecked();
    });

    it('lets the trader set their own periods with auto-tune off', () => {
        runInAction(() => {
            engine.line_settings = { ...DEFAULT_LINE_SETTINGS, auto: false };
        });
        render(<LineSettingsPanel onClose={jest.fn()} />);
        const slow = screen.getByLabelText(/Slow period/) as HTMLInputElement;
        expect(slow).toBeEnabled();
        expect(slow.value).toBe('34');
        fireEvent.change(slow, { target: { value: '48' } });
        expect(engine.updateGravitonSetting).toHaveBeenCalledWith('slow', 48);
        fireEvent.change(screen.getByLabelText(/^Period/), { target: { value: '30' } });
        expect(engine.updatePulseSetting).toHaveBeenCalledWith('period', 30);
    });

    it('sends every change, show switch, auto-tune, reset and close', () => {
        const onClose = jest.fn();
        render(<LineSettingsPanel onClose={onClose} />);
        fireEvent.change(screen.getAllByLabelText(/Smoothing/)[1], { target: { value: '12' } });
        expect(engine.updatePulseSetting).toHaveBeenCalledWith('smoothing', 12);
        fireEvent.click(screen.getByRole('checkbox', { name: /Smart auto-tune/ }));
        expect(engine.setLineAuto).toHaveBeenCalledWith(false);
        fireEvent.click(screen.getByRole('checkbox', { name: 'Show Pulse' }));
        expect(engine.toggleIndicator).toHaveBeenCalledWith('pulse');
        fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
        expect(engine.resetLineSettings).toHaveBeenCalled();
        fireEvent.keyDown(window, { key: 'Escape' });
        fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));
        expect(onClose).toHaveBeenCalledTimes(2);
    });
});
