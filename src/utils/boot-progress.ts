// The welcome screen is plain HTML and CSS inside index.html, so it shows at once, before any of the app's code has
// loaded. Its script (window.__appBoot) waits for the app to report how far it got: it fills the progress ring,
// ticks off the steps and fades out once the workspace is ready (after a short minimum, or a time limit).

export type TBootStep = 'engine' | 'markets' | 'workspace';

type TBootApi = {
    step?: (id: TBootStep) => void;
    ready?: () => void;
    dismiss?: () => void;
    network?: (state: string) => void;
    isOffline?: () => boolean;
};

const getBoot = (): TBootApi | undefined =>
    typeof window === 'undefined' ? undefined : (window as unknown as { __appBoot?: TBootApi }).__appBoot;

/** engine: the app's code runs; markets: the market connection is open; workspace: the bot builder is ready. */
export const bootStep = (id: TBootStep) => getBoot()?.step?.(id);

/** Everything is loaded: fade the welcome screen out. */
export const bootReady = () => getBoot()?.ready?.();

/** Hides the welcome screen now, so an error message under it can be read. */
export const bootDismiss = () => getBoot()?.dismiss?.();

/** Shows the connection state on the welcome screen while it is still up (see network-recovery.ts). */
export const showBootNetworkState = (state: string) => getBoot()?.network?.(state);

/** The welcome screen found the connection down before the app's code ran. */
export const isBootOffline = () => !!getBoot()?.isOffline?.();
