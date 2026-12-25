import localForage from 'localforage';
import { api_base } from '@/external/bot-skeleton';
import { localize } from '@deriv-com/translations';
import { NOT_CONNECTED, TradeJournalStore, TSend } from './journal-store';

const READY_TIMEOUT_MS = 15000;
const POLL_MS = 300;

/**
 * The account's authorised socket (the legacy login's, or the new Deriv login's options socket), once it is ready:
 * the journal reads the profit table over the same connection the bot trades on.
 */
const connectToDerivAccount = async (timeout_ms = READY_TIMEOUT_MS): Promise<TSend> => {
    const started = Date.now();
    while (!(api_base.api && api_base.is_authorized)) {
        if (Date.now() - started > timeout_ms) {
            // With a code, so the journal waits for the connection and tries again by itself (isDisconnected).
            throw {
                error: {
                    code: NOT_CONNECTED,
                    message: localize('Not connected to your Deriv account yet. Try again in a moment.'),
                },
            };
        }
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
    return request => api_base.api.send(request);
};

// Months read are kept in this browser's IndexedDB (through localForage), so the journal opens on them at once.
const months = localForage.createInstance({ name: 'trade_journal', storeName: 'months' });

export const trade_journal = new TradeJournalStore(() => connectToDerivAccount(), {
    cache: { get: key => months.getItem(key), set: (key, value) => months.setItem(key, value) },
});
