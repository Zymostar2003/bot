import { makeAutoObservable } from 'mobx';
import { aiMode } from '@/utils/ai-mode/ai-mode';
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

const pick = (label: string) => ({
    contract: 'DIGITEVEN' as const,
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
});
