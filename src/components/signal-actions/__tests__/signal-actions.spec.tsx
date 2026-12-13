import { fireEvent, render, screen } from '@testing-library/react';
import SignalActions from '../signal-actions';

const renderActions = (contract?: string) => {
    const onStart = jest.fn();
    render(<SignalActions is_ready is_busy={false} is_bot_running={false} onStart={onStart} contract={contract} />);
    return onStart;
};

describe('SignalActions', () => {
    it('offers AI mode for a signal with a pullback', () => {
        const onStart = renderActions('DIGITEVEN');
        const ai = screen.getByTestId('dt_signal_ai');
        expect(ai).toBeEnabled();
        expect(ai).toHaveTextContent('Pullback · 4 runs · repeat');
        fireEvent.click(ai);
        expect(onStart).toHaveBeenCalledWith('ai');
    });

    it.each(['DIGITMATCH', 'DIGITDIFF'])('turns AI mode off for %s, leaving Open bot and Auto run', contract => {
        renderActions(contract);
        expect(screen.getByTestId('dt_signal_ai')).toBeDisabled();
        expect(screen.getByTestId('dt_signal_ai')).toHaveTextContent('Not for Matches/Differs');
        expect(screen.getByTestId('dt_signal_open')).toBeEnabled();
        expect(screen.getByTestId('dt_signal_auto')).toBeEnabled();
    });
});
