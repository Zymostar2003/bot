// What the site does when the device comes back online after losing its connection.
//
// While offline, every tab's live connections fail (DTrader shows "Connection failed", streams stop) and they
// don't all come back by themselves. So once the connection has been back for SETTLE_MS:
// - no bot running: the page refreshes, which reconnects everything at once;
// - a bot running (or a contract still open): the page is left alone, since a refresh would stop the bot. The
//   bot's own socket reconnects by itself (see connection-recovery.ts), and NETWORK_RESTORED_EVENT tells the
//   other parts, such as the DTrader tab, to reconnect.

export const NETWORK_RESTORED_EVENT = 'app:network-restored';
export const SETTLE_MS = 1500;

type TNetworkRecoveryOptions = {
    /** A refresh now would interrupt something (a running bot). */
    isBusy: () => boolean;
    reload?: () => void;
    settle_ms?: number;
};

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export const startNetworkRecovery = ({
    isBusy,
    reload = () => window.location.reload(),
    settle_ms = SETTLE_MS,
}: TNetworkRecoveryOptions) => {
    let was_offline = isOffline();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cancel = () => {
        if (timer) clearTimeout(timer);
        timer = null;
    };

    const onOffline = () => {
        was_offline = true;
        cancel();
    };

    const onOnline = () => {
        if (!was_offline) return;
        cancel();
        // Networks often flap while reconnecting: act once the connection has held for a moment.
        timer = setTimeout(() => {
            timer = null;
            if (isOffline()) return;
            was_offline = false;
            if (isBusy()) window.dispatchEvent(new Event(NETWORK_RESTORED_EVENT));
            else reload();
        }, settle_ms);
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
        cancel();
        window.removeEventListener('offline', onOffline);
        window.removeEventListener('online', onOnline);
    };
};

/** Calls `listener` when the connection came back but the page was not refreshed. */
export const onNetworkRestored = (listener: () => void) => {
    window.addEventListener(NETWORK_RESTORED_EVENT, listener);
    return () => window.removeEventListener(NETWORK_RESTORED_EVENT, listener);
};
