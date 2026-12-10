import React from 'react';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { load, save_types } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import {
    LabelPairedChevronRightCaptionRegularIcon,
    LabelPairedShieldCheckCaptionRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { Localize } from '@deriv-com/translations';
import { DELTAPRIME_BOTS, TDeltaprimeBot } from './bots';
import './deltaprime-bots.scss';

// Bot Builder's workspace is created once the app starts; wait briefly for it if the user
// taps a bot straight after opening the page.
const waitForWorkspace = async (timeout_ms = 10000) => {
    const started = Date.now();
    while (Date.now() - started < timeout_ms) {
        // derivWorkspace is set on the global Blockly by DBot at runtime; Blockly's own types don't know it.
        const workspace = (window.Blockly as unknown as { derivWorkspace?: unknown } | undefined)?.derivWorkspace;
        if (workspace) return workspace;
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    return null;
};

const DeltaprimeBots = observer(() => {
    const { dashboard } = useStore();
    const [loading_id, setLoadingId] = React.useState<string | null>(null);
    const [error, setError] = React.useState('');

    const openBot = async (bot: TDeltaprimeBot) => {
        if (loading_id) return;
        setLoadingId(bot.id);
        setError('');
        try {
            const [block_string, workspace] = await Promise.all([bot.loadXml(), waitForWorkspace()]);
            if (!workspace) throw new Error('Bot Builder is not ready yet.');
            const result = await load({
                block_string,
                file_name: bot.name,
                workspace,
                from: save_types.UNSAVED,
                drop_event: null,
                strategy_id: null,
                showIncompatibleStrategyDialog: null,
            });
            if (result?.error) throw new Error(result.error);
            dashboard.setActiveTab(DBOT_TABS.BOT_BUILDER);
        } catch (e) {
            setError(`Could not open ${bot.name}. Please try again.`);
            // eslint-disable-next-line no-console
            console.error('Failed to load Deltaprime bot:', e);
        } finally {
            setLoadingId(null);
        }
    };

    return (
        <div className='deltaprime-bots'>
            <p className='deltaprime-bots__intro'>
                <Localize i18n_default_text='Tap a bot to open it in Bot Builder.' />
            </p>
            {error && (
                <p className='deltaprime-bots__error' role='alert'>
                    {error}
                </p>
            )}
            <div className='deltaprime-bots__list'>
                {DELTAPRIME_BOTS.map(bot => (
                    <button
                        key={bot.id}
                        type='button'
                        className='deltaprime-bots__card'
                        onClick={() => openBot(bot)}
                        disabled={loading_id !== null}
                        aria-busy={loading_id === bot.id}
                    >
                        <span className='deltaprime-bots__icon'>
                            <LabelPairedShieldCheckCaptionRegularIcon height='28px' width='28px' fill='#fff' />
                        </span>
                        <span className='deltaprime-bots__body'>
                            <span className='deltaprime-bots__name'>{bot.name}</span>
                            <span className='deltaprime-bots__description'>{bot.description}</span>
                            <span className='deltaprime-bots__tags'>
                                {bot.tags.map(tag => (
                                    <span key={tag} className='deltaprime-bots__tag'>
                                        {tag}
                                    </span>
                                ))}
                            </span>
                        </span>
                        <span className='deltaprime-bots__action'>
                            {loading_id === bot.id ? (
                                <Localize i18n_default_text='Opening…' />
                            ) : (
                                <LabelPairedChevronRightCaptionRegularIcon
                                    height='20px'
                                    width='20px'
                                    fill='var(--text-less-prominent)'
                                />
                            )}
                        </span>
                    </button>
                ))}
            </div>
        </div>
    );
});

export default DeltaprimeBots;
