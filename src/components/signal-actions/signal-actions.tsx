import classNames from 'classnames';
import type { TStartMode } from '@/utils/agent/start-signal-bot';
import { isAiModeContract } from '@/utils/ai-mode/ai-mode';
import { Localize, localize } from '@deriv-com/translations';
import './signal-actions.scss';

type TSignalActionsProps = {
    is_ready: boolean;
    is_busy: boolean;
    /** A bot is already running: Auto run and AI mode need it stopped first. */
    is_bot_running: boolean;
    onStart: (mode: TStartMode) => void;
    /** The signal's contract type. AI mode is off for Matches/Differs, which have no pullback to wait for. */
    contract?: string | null;
    className?: string;
};

/** The three ways to take a signal, side by side. */
export const SignalActions = ({
    is_ready,
    is_busy,
    is_bot_running,
    onStart,
    contract,
    className,
}: TSignalActionsProps) => {
    const no_pullback = !!contract && !isAiModeContract(contract);
    let ai_title = localize(
        'Wait for the double pullback (against, 2 for, 2 against), run 4 trades, then wait again; repeat'
    );
    if (is_bot_running) ai_title = localize('Stop the running bot first');
    else if (no_pullback) ai_title = localize('Not for Matches/Differs: they have no pullback to wait for');
    return (
        <div className={classNames('signal-actions', className)} role='group' aria-label={localize('Take the signal')}>
            <button
                type='button'
                className='signal-actions__btn'
                disabled={!is_ready || is_busy}
                title={localize('Set the bot to the signal; you press Run')}
                onClick={() => onStart('open')}
                data-testid='dt_signal_open'
            >
                <b>
                    <Localize i18n_default_text='Open bot' />
                </b>
                <small>
                    <Localize i18n_default_text='You press Run' />
                </small>
            </button>
            <button
                type='button'
                className='signal-actions__btn signal-actions__btn--auto'
                disabled={!is_ready || is_busy || is_bot_running}
                title={
                    is_bot_running
                        ? localize('Stop the running bot first')
                        : localize('Set the bot to the signal and run it straight away')
                }
                onClick={() => onStart('auto')}
                data-testid='dt_signal_auto'
            >
                <b>
                    <Localize i18n_default_text='Auto run' />
                </b>
                <small>
                    <Localize i18n_default_text='Runs at once' />
                </small>
            </button>
            <button
                type='button'
                className='signal-actions__btn signal-actions__btn--ai'
                disabled={!is_ready || is_busy || is_bot_running || no_pullback}
                title={ai_title}
                onClick={() => onStart('ai')}
                data-testid='dt_signal_ai'
            >
                <b>
                    <Localize i18n_default_text='AI mode' />
                </b>
                <small>
                    {no_pullback ? (
                        <Localize i18n_default_text='Not for Matches/Differs' />
                    ) : (
                        <Localize i18n_default_text='Pullback · 4 runs · repeat' />
                    )}
                </small>
            </button>
        </div>
    );
};

export default SignalActions;
