import { when } from 'mobx';
import { DBOT_TABS } from '@/constants/bot-contents';
import { aiMode } from '@/utils/ai-mode/ai-mode';
import { openRiskManagerBot, TRiskManagerPick } from './open-risk-manager';

/**
 * How a signal is taken:
 *   open  load the Universal Risk Manager set to the signal; the user presses Run
 *   auto  the same, then run it straight away
 *   ai    the same, run it, and let AI mode pace it: 4 runs, wait for a pullback against the signal, repeat
 */
export type TStartMode = 'open' | 'auto' | 'ai';

type TStores = {
    run_panel: { run_id: string; onRunButtonClick: () => unknown };
    dashboard: { setActiveTab: (tab: number) => void };
};

// Time Bot Builder gets to show the loaded bot before it is run.
const SETTLE_MS = 400;

export const startSignalBot = async (
    pick: TRiskManagerPick & { label: string },
    mode: TStartMode,
    { run_panel, dashboard }: TStores
) => {
    aiMode.disarm();
    const { label, ...bot_pick } = pick;
    await openRiskManagerBot(bot_pick);
    dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
    if (mode === 'open') return;

    await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    // AI mode lasts for this run only. Armed before Run so the first purchase is already counted; it stands down
    // if the run does not start (a login prompt, a self-exclusion limit) and once any later run starts.
    if (mode === 'ai') aiMode.arm({ symbol: pick.symbol, contract: pick.contract, barrier: pick.barrier, label });
    const previous_run = run_panel.run_id;
    await run_panel.onRunButtonClick();
    if (mode !== 'ai') return;
    const this_run = run_panel.run_id;
    if (this_run === previous_run) {
        aiMode.disarm();
        return;
    }
    when(
        () => run_panel.run_id !== this_run,
        () => aiMode.disarm()
    );
};
