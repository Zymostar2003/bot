// After a deploy, a page that was loaded before it (an open tab, a resumed PWA, a cached copy) still runs the old
// bundle, which asks for code and style chunks by their old names. The new deploy no longer has them, so the
// request fails with "Loading CSS chunk … failed" / ChunkLoadError and the app shows an error page. Reloading
// fetches the new index.html and its new chunks, so the first such failure reloads the page, once per minute at
// most so a chunk that is genuinely missing cannot cause a reload loop.
//
// A chunk also fails to load when the connection is down. Reloading then fails as well (and used up the one
// reload a minute, so the page stayed stuck after the connection came back). So the connection is checked
// first: when it is down, the network watchdog refreshes the page once it is back (see network-recovery.ts).

import { bootDismiss } from './boot-progress';
import { checkConnection, reportConnectionProblem } from './network-recovery';

const RELOAD_KEY = 'chunk_reload_at';
const RELOAD_GAP_MS = 60_000;

export const isChunkLoadError = (error: unknown): boolean => {
    if (!error) return false;
    const name = (error as Error).name ?? '';
    const message = typeof error === 'string' ? error : String((error as Error).message ?? '');
    return (
        name === 'ChunkLoadError' ||
        /Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
            message
        )
    );
};

/** Reloads the page unless it already did so in the last minute. Returns whether it reloads. */
export const reloadForNewVersion = (now = Date.now()): boolean => {
    try {
        const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
        if (now - last < RELOAD_GAP_MS) return false;
        window.sessionStorage.setItem(RELOAD_KEY, String(now));
    } catch {
        // Without storage there is no loop guard, so leave the page as it is.
        return false;
    }
    window.location.reload();
    return true;
};

export type TChunkFailureOutcome = 'reloading' | 'offline' | 'failed';

/** Deals with a chunk that failed to load: waits for the connection when it is down (offline), else reloads for
 * a new version (reloading), unless that already happened in the last minute (failed). */
export const handleChunkFailure = async (): Promise<TChunkFailureOutcome> => {
    if (!(await checkConnection())) {
        // The watchdog refreshes the page once the connection is back (or offers to, while a bot runs).
        reportConnectionProblem(true);
        return 'offline';
    }
    if (reloadForNewVersion()) return 'reloading';
    bootDismiss();
    return 'failed';
};

/** Catches chunk failures outside React's error boundaries (lazy imports in stores, preloads). */
export const installChunkReload = () => {
    let is_handling = false;
    const onChunkFailure = () => {
        if (is_handling) return;
        is_handling = true;
        handleChunkFailure().finally(() => {
            is_handling = false;
        });
    };
    window.addEventListener('unhandledrejection', event => {
        if (isChunkLoadError(event.reason)) onChunkFailure();
    });
    window.addEventListener('error', event => {
        if (isChunkLoadError(event.error ?? event.message)) onChunkFailure();
    });
};
