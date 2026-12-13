import React from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { dismissNetworkRestored, getNetworkState, onNetworkStateChange, TNetworkState } from '@/utils/network-recovery';
import { localize } from '@deriv-com/translations';
import './network-status.scss';

const useNetworkState = () => {
    const [state, setState] = React.useState<TNetworkState>(getNetworkState);
    React.useEffect(() => onNetworkStateChange(setState), []);
    return state;
};

// Says when the connection is down (the page then refreshes by itself once it is back), and, when it came back
// while a bot ran, offers the refresh that was held back so the bot would not stop.
const NetworkStatus = observer(() => {
    const state = useNetworkState();
    const is_bot_running = !!useStore()?.run_panel?.is_stop_button_visible;

    if (state === 'offline') {
        return (
            <div className='network-status network-status--offline' role='status' aria-live='polite'>
                <span className='network-status__dot' aria-hidden='true' />
                <span className='network-status__text'>
                    {is_bot_running
                        ? localize('No internet connection. Waiting for it to come back…')
                        : localize('No internet connection. The page refreshes by itself once it is back.')}
                </span>
            </div>
        );
    }

    if (state === 'restored') {
        const refresh = () => {
            if (is_bot_running && !window.confirm(localize('Your bot is running. Refreshing the page will stop it.')))
                return;
            window.location.reload();
        };
        return (
            <div className='network-status network-status--restored' role='status' aria-live='polite'>
                <span className='network-status__dot' aria-hidden='true' />
                <span className='network-status__text'>
                    {localize("You're back online. Refresh to reload every tab.")}
                </span>
                <button type='button' className='network-status__refresh' onClick={refresh}>
                    {localize('Refresh')}
                </button>
                <button
                    type='button'
                    className='network-status__close'
                    onClick={dismissNetworkRestored}
                    aria-label={localize('Close')}
                >
                    ×
                </button>
            </div>
        );
    }

    return null;
});

export default NetworkStatus;
