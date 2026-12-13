import React from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import {
    dismissNetworkRestored,
    getNetworkState,
    isNetworkReloadPending,
    onNetworkStateChange,
    TNetworkState,
} from '@/utils/network-recovery';
import { localize } from '@deriv-com/translations';
import './network-status.scss';

const useNetworkState = () => {
    const [state, setState] = React.useState<TNetworkState>(getNetworkState);
    React.useEffect(() => onNetworkStateChange(setState), []);
    return state;
};

// The banner sits just below the tab bar. Over it (as it was), it hid every tab on a phone, so nothing could be
// opened until the page came back. Taps also go through the banner, except on its buttons (see the stylesheet).
export const TAB_BAR_SELECTOR = '.dc-tabs__list--main__tabs';
const GAP_PX = 8;

const useTopBelowTabBar = (is_shown: boolean) => {
    const [top, setTop] = React.useState<number | null>(null);
    React.useLayoutEffect(() => {
        if (!is_shown) return undefined;
        const measure = () => {
            const bottom = document.querySelector(TAB_BAR_SELECTOR)?.getBoundingClientRect().bottom ?? 0;
            setTop(bottom > 0 ? Math.round(bottom) + GAP_PX : null);
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [is_shown]);
    return top;
};

// Says when the connection is down (the page then refreshes by itself once it is back), and, when it came back
// while a bot ran, offers the refresh that was held back so the bot would not stop.
const NetworkStatus = observer(() => {
    const state = useNetworkState();
    const is_bot_running = !!useStore()?.run_panel?.is_stop_button_visible;
    const top = useTopBelowTabBar(state === 'offline' || state === 'restored');
    const style = top === null ? undefined : { top };

    if (state === 'offline') {
        return (
            <div className='network-status network-status--offline' role='status' aria-live='polite' style={style}>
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
        // No bot running: the page refreshes by itself once the last refresh is far enough back.
        const is_refresh_coming = !is_bot_running && isNetworkReloadPending();
        return (
            <div className='network-status network-status--restored' role='status' aria-live='polite' style={style}>
                <span className='network-status__dot' aria-hidden='true' />
                <span className='network-status__text'>
                    {is_refresh_coming
                        ? localize("You're back online. The page refreshes in a moment.")
                        : localize("You're back online. Refresh to reload every tab.")}
                </span>
                <button type='button' className='network-status__refresh' onClick={refresh}>
                    {is_refresh_coming ? localize('Refresh now') : localize('Refresh')}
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
