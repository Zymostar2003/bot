import { IReactionDisposer, when } from 'mobx';
import { DBOT_TABS } from '@/constants/bot-contents';
import { aiMode, isAiModeContract } from '@/utils/ai-mode/ai-mode';
import { openRiskManagerBot, TRiskManagerPick } from './open-risk-manager';

/**
 * How a signal is taken:
 *   open  load the Universal Risk Manager set to the signal; the user presses Run
 *   auto  the same, then run it straight away
 *   ai    the same, run it, and let AI mode pace it: 4 runs, wait for the double pullback, repeat
 */
export type TStartMode = 'open' | 'auto' | 'ai';

type TStores = {
    run_panel: { run_id: string; onRunButtonClick: (options?: { quiet?: boolean }) => unknown };
    dashboard: { setActiveTab: (tab: number) => void };
};

// Time Bot Builder gets to show the loaded bot before it is run.
const SETTLE_MS = 400;

// The watcher that stands the last AI mode run down. Only one at a time: a watcher left over from an earlier AI
// mode run would otherwise see this run start and switch the new AI mode off straight away.
let stop_watch: IReactionDisposer | null = null;

export const startSignalBot = async (
    pick: TRiskManagerPick & { label: string },
    requested_mode: TStartMode,
    { run_panel, dashboard }: TStores,
    /** Dashboard tab to go back to once Run has been pressed (the Signal Engine stays on its chart). */
    { return_tab }: { return_tab?: number } = {}
) => {
    // Matches/Differs have no pullback to wait for: the buttons don't offer AI mode for them, and if asked anyway
    // the bot runs plainly.
    const mode = requested_mode === 'ai' && !isAiModeContract(pick.contract) ? 'auto' : requested_mode;
    stop_watch?.();
    stop_watch = null;
    aiMode.disarm();
    const { label, ...bot_pick } = pick;
    // A signal opens and runs the bot without toasts: they pile up over Bot Builder's summary on a phone.
    await openRiskManagerBot(bot_pick, { quiet: true });
    dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
    if (mode === 'open') return;

    await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    // AI mode lasts for this run only. Armed before Run so the first purchase is already counted; it stands down
    // if the run does not start (a login prompt, a self-exclusion limit) and once any later run starts.
    const plan = { symbol: pick.symbol, contract: pick.contract, barrier: pick.barrier, label };
    if (mode === 'ai') aiMode.arm(plan);
    const previous_run = run_panel.run_id;
    await run_panel.onRunButtonClick({ quiet: true });
    if (return_tab !== undefined) dashboard.setActiveTab(return_tab);
    if (mode !== 'ai') return;
    const this_run = run_panel.run_id;
    if (this_run === previous_run) {
        aiMode.disarm(plan);
        return;
    }
    stop_watch = when(
        () => run_panel.run_id !== this_run,
        () => aiMode.disarm(plan)
    );
};
