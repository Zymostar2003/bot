import { act, fireEvent, render, screen } from '@testing-library/react';
import { copilotChat } from '@/utils/copilot/chat-store';
import { TBrainPick } from '@/utils/signal-brain/brain';
import CopilotPanel from '../copilot-panel';

jest.mock('@/utils/copilot/client', () => ({ askRemote: jest.fn() }));

const pick = (patch: Partial<TBrainPick> = {}) =>
    ({
        group: 'overunder',
        contract: 'DIGITUNDER',
        barrier: 6,
        chance: 64.7,
        fair: 63.7,
        level: 'watch',
        score: 60,
        forecast: { mode: 'follow' },
        ...patch,
    }) as TBrainPick;

const snapshot = { symbol: 'R_100', symbol_name: 'Volatility 100 Index', records: [], report: null, stored_rows: 0 };

const renderPanel = (props: Partial<React.ComponentProps<typeof CopilotPanel>> = {}) => {
    const onOpenBot = jest.fn();
    render(
        <CopilotPanel
            getSnapshot={() => snapshot}
            onClose={jest.fn()}
            onOpenBot={onOpenBot}
            can_trade
            is_loading={false}
            {...props}
        />
    );
    return onOpenBot;
};

describe('CopilotPanel', () => {
    beforeEach(() => {
        copilotChat.clear();
        copilotChat.setWatch(true);
        copilotChat.endSignal('asset');
    });

    it('makes a lean alert a button that opens the bot set to that trade', () => {
        const onOpenBot = renderPanel();
        act(() =>
            copilotChat.pushAlerts(
                [
                    {
                        kind: 'lead',
                        tone: 'info',
                        key: 'lead:overunder',
                        text: 'Over/Under now leaning **UNDER 6**',
                        epoch: 1,
                        pick: { contract: 'DIGITUNDER', barrier: 6, word: 'UNDER 6' },
                    },
                    { kind: 'shift', tone: 'info', key: 'shift:100', text: 'Digit **3** falling fast', epoch: 1 },
                ],
                snapshot
            )
        );
        const buttons = screen.getAllByTestId('dt_copilot_alert_bot');
        expect(buttons).toHaveLength(1); // the digit shift names no trade
        expect(buttons[0]).toHaveTextContent('Trade UNDER 6 → set up bot');
        fireEvent.click(buttons[0]);
        expect(onOpenBot).toHaveBeenCalledWith({ contract: 'DIGITUNDER', barrier: 6, word: 'UNDER 6' });
    });

    it('disables the alert button where Deriv has no digit contracts', () => {
        renderPanel({ can_trade: false });
        act(() =>
            copilotChat.pushAlerts(
                [
                    {
                        kind: 'lead',
                        tone: 'info',
                        key: 'lead:evenodd',
                        text: 'Even/Odd now leaning **EVEN**',
                        epoch: 1,
                        pick: { contract: 'DIGITEVEN', barrier: null, word: 'EVEN' },
                    },
                ],
                snapshot
            )
        );
        expect(screen.getByTestId('dt_copilot_alert_bot')).toBeDisabled();
    });

    it('shows the pick being checked, then the signal once it has held', () => {
        const now = jest.spyOn(Date, 'now');
        renderPanel();
        expect(screen.getByTestId('dt_copilot_signal')).toHaveTextContent('Waiting for the AI to lean');

        now.mockReturnValue(1_000_000);
        act(() => copilotChat.observePicks([pick()], 'R_100', 'Volatility 100 Index'));
        expect(screen.getByTestId('dt_copilot_signal_word')).toHaveTextContent('UNDER 6');
        expect(screen.getByTestId('dt_copilot_signal')).toHaveTextContent('Checking the AI’s pick… signal in 10 s');

        now.mockReturnValue(1_010_000);
        act(() => copilotChat.observePicks([pick()], 'R_100', 'Volatility 100 Index'));
        expect(screen.getByTestId('dt_copilot_signal_bot')).toHaveTextContent('Set up bot');
        now.mockRestore();
    });
});
