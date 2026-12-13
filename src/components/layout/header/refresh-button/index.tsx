import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { LabelPairedArrowRotateRightMdRegularIcon } from '@deriv/quill-icons/LabelPaired';
import { localize } from '@deriv-com/translations';
import './refresh-button.scss';

// Refreshes the whole page, e.g. once the network is back and something is still stuck. A running bot would
// stop, so that needs a confirmation.
const RefreshButton = observer(() => {
    const is_bot_running = !!useStore()?.run_panel?.is_stop_button_visible;
    const label = localize('Refresh');

    const refresh = () => {
        if (is_bot_running && !window.confirm(localize('Your bot is running. Refreshing the page will stop it.')))
            return;
        window.location.reload();
    };

    return (
        <button type='button' className='refresh-button' onClick={refresh} aria-label={label} title={label}>
            <LabelPairedArrowRotateRightMdRegularIcon fill='var(--text-general)' width={20} height={20} />
        </button>
    );
});

export default RefreshButton;
