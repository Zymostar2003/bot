import { makeAutoObservable } from 'mobx';
import { aiMode } from '@/utils/ai-mode/ai-mode';
import { openRiskManagerBot } from '../open-risk-manager';
import { startSignalBot } from '../start-signal-bot';

jest.mock('../open-risk-manager', () => ({ openRiskManagerBot: jest.fn(() => Promise.resolve()) }));

const makeStores = () => {
    const run_panel = makeAutoObservable({
        run_id: '',
        runs: 0,
        onRunButtonClick() {
            this.runs++;
            this.run_id = `run-${this.runs}`;
        },
    });
    return { run_panel, dashboard: { setActiveTab: jest.fn() } };
};

const pick = (label: string, contract: 'DIGITEVEN' | 'DIGITMATCH' | 'DIGITDIFF' = 'DIGITEVEN') => ({
    contract,
    barrier: null,
    label,
    symbol: 'R_10',
    market: 'synthetic_index',
    submarket: 'random_index',
});

describe('startSignalBot and AI mode', () => {
    afterEach(() => aiMode.disarm());

    it('keeps AI mode on for a second AI mode run (the first run must not switch it off)', async () => {
        const stores = makeStores();
        await startSignalBot(pick('EVEN'), 'ai', stores);
        expect(aiMode.get().plan?.label).toBe('EVEN');
        await startSignalBot(pick('ODD'), 'ai', stores);
        expect(aiMode.get().plan?.label).toBe('ODD');
    });

    it('stands down when a later normal run starts', async () => {
        const stores = makeStores();
        await startSignalBot(pick('EVEN'), 'ai', stores);
        stores.run_panel.onRunButtonClick();
        expect(aiMode.is_armed).toBe(false);
    });

    it('is off for Open bot and Auto run', async () => {
        const stores = makeStores();
        await startSignalBot(pick('EVEN'), 'ai', stores);
        await startSignalBot(pick('EVEN'), 'auto', stores);
        expect(aiMode.is_armed).toBe(false);
    });

    it('opens and runs the bot without toasts (they would cover Bot Builder on a phone)', async () => {
        const stores = makeStores();
        const run = jest.spyOn(stores.run_panel, 'onRunButtonClick');
        await startSignalBot(pick('EVEN'), 'auto', stores);
        expect(openRiskManagerBot).toHaveBeenLastCalledWith(expect.objectContaining({ symbol: 'R_10' }), {
            quiet: true,
        });
        expect(run).toHaveBeenCalledWith({ quiet: true });
    });

    it('runs Matches/Differs plainly, without AI mode', async () => {
        const stores = makeStores();
        await startSignalBot(pick('MATCHES 4', 'DIGITMATCH'), 'ai', stores);
        expect(aiMode.is_armed).toBe(false);
        expect(stores.run_panel.runs).toBe(1);
        await startSignalBot(pick('DIFFERS 4', 'DIGITDIFF'), 'ai', stores);
        expect(aiMode.is_armed).toBe(false);
    });

    it('runs a Rise bot and goes back to the tab it came from', async () => {
        const stores = makeStores();
        await startSignalBot({ ...pick('RISE'), contract: 'CALL' }, 'auto', stores, { return_tab: 6 });
        expect(openRiskManagerBot).toHaveBeenLastCalledWith(
            expect.objectContaining({ contract: 'CALL', symbol: 'R_10' }),
            { quiet: true }
        );
        expect(stores.run_panel.runs).toBe(1);
        // Bot Builder first (to show the loaded bot), then back.
        expect(stores.dashboard.setActiveTab.mock.calls).toEqual([[1], [6]]);
    });
});
