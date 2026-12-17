import React from 'react';
import { observer } from 'mobx-react-lite';
import { toast } from 'react-toastify';
import { DBOT_TABS } from '@/constants/bot-contents';
import { api_base } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import { startSignalBot } from '@/utils/agent/start-signal-bot';
import { Localize, localize } from '@deriv-com/translations';

type TDirection = 'CALL' | 'PUT';

/**
 * Rise / Fall on the Signal Engine's asset: one tap sets the Universal Risk Manager to that asset and contract and
 * runs it (the Scanner's Auto run), then comes back to the chart. The bot's own stake, martingale, take profit and
 * stop loss stay as last set in Bot Builder.
 */
const RiseFallTrade = observer(() => {
    const root_store = useStore();
    const { signal_engine, run_panel } = root_store;
    const { symbol } = signal_engine;
    const [busy, setBusy] = React.useState<TDirection | null>(null);
    const is_running = run_panel.is_running;

    const start = async (contract: TDirection) => {
        const info = (
            (api_base.active_symbols ?? []) as { symbol?: string; market?: string; submarket?: string }[]
        ).find(item => item.symbol === symbol);
        setBusy(contract);
        try {
            await startSignalBot(
                {
                    contract,
                    barrier: null,
                    label: contract === 'CALL' ? 'RISE' : 'FALL',
                    symbol,
                    market: info?.market ?? 'synthetic_index',
                    submarket: info?.submarket ?? 'random_index',
                },
                'auto',
                root_store,
                { return_tab: DBOT_TABS.SIGNAL_ENGINE }
            );
        } catch {
            toast.error(localize('Could not start the bot. Please try again.'));
        } finally {
            setBusy(null);
        }
    };

    const disabled = !symbol || !!busy || is_running;
    const title = is_running ? localize('Stop the running bot first') : undefined;

    return (
        <div className='signal-engine-rf-trade' role='group' aria-label={localize('Trade Rise/Fall on this asset')}>
            <button
                type='button'
                className='signal-engine-rf-trade__btn signal-engine-rf-trade__btn--rise'
                disabled={disabled}
                title={title ?? localize('Set the bot to Rise on this asset and run it')}
                onClick={() => start('CALL')}
                data-testid='dt_se_rise'
            >
                {busy === 'CALL' ? localize('Starting…') : `▲ ${localize('Rise')}`}
            </button>
            <button
                type='button'
                className='signal-engine-rf-trade__btn signal-engine-rf-trade__btn--fall'
                disabled={disabled}
                title={title ?? localize('Set the bot to Fall on this asset and run it')}
                onClick={() => start('PUT')}
                data-testid='dt_se_fall'
            >
                {busy === 'PUT' ? localize('Starting…') : `▼ ${localize('Fall')}`}
            </button>
            <small className='signal-engine-rf-trade__note'>
                {is_running ? (
                    <Localize i18n_default_text='Bot running: stop it to switch' />
                ) : (
                    <Localize i18n_default_text='Runs the Universal Risk Manager; stake and limits as set in Bot Builder' />
                )}
            </small>
        </div>
    );
});

export default RiseFallTrade;
