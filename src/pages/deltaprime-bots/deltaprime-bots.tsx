import React from 'react';
import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { Localize } from '@deriv-com/translations';
import { DELTAPRIME_BOTS, NORMAL_BOTS, TDeltaprimeBot } from './bots';
import { loadBotIntoBuilder } from './open-bot';
import PastTicksTest from './past-ticks-test';
import './deltaprime-bots.scss';

const RobotIcon = () => (
    <svg className='deltaprime-bots__robot' viewBox='0 0 48 48' aria-hidden='true'>
        <line x1='24' y1='4' x2='24' y2='10' stroke='#4a76d1' strokeWidth='2.5' strokeLinecap='round' />
        <circle cx='24' cy='4' r='3' fill='#f87171' />
        <rect x='3' y='20' width='5' height='12' rx='2' fill='#4a76d1' />
        <rect x='40' y='20' width='5' height='12' rx='2' fill='#4a76d1' />
        <rect x='7' y='10' width='34' height='32' rx='8' fill='#dbe7ff' stroke='#4a76d1' strokeWidth='2.5' />
        <circle cx='17' cy='22' r='4.5' fill='#fff' stroke='#4a76d1' strokeWidth='2' />
        <circle cx='31' cy='22' r='4.5' fill='#fff' stroke='#4a76d1' strokeWidth='2' />
        <circle cx='17' cy='22' r='2' fill='#1e3a8a' />
        <circle cx='31' cy='22' r='2' fill='#1e3a8a' />
        <rect x='14' y='31' width='20' height='6' rx='2' fill='#fff' stroke='#4a76d1' strokeWidth='2' />
        <path d='M19 31v6M24 31v6M29 31v6' stroke='#4a76d1' strokeWidth='1.5' />
    </svg>
);

const StarIcon = () => (
    <svg viewBox='0 0 24 24' aria-hidden='true'>
        <path d='M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z' fill='#facc15' />
    </svg>
);

// The tab has two sections, the scalper bots and the normal (tick-skipping) bots, both loaded into Bot Builder.
type TSection = 'scalper' | 'normal';
const SECTIONS: { id: TSection; label: string }[] = [
    { id: 'scalper', label: 'Scalper bots' },
    { id: 'normal', label: 'Normal bots' },
];
const BOT_LISTS: Record<TSection, TDeltaprimeBot[]> = {
    scalper: DELTAPRIME_BOTS,
    normal: NORMAL_BOTS,
};
const SECTION_KEY = 'deltaprime_bots_section';
const readSection = (): TSection => {
    try {
        const saved = window.sessionStorage.getItem(SECTION_KEY);
        return SECTIONS.some(({ id }) => id === saved) ? (saved as TSection) : 'scalper';
    } catch {
        return 'scalper';
    }
};

const DeltaprimeBots = observer(() => {
    const { dashboard } = useStore();
    const [loading_id, setLoadingId] = React.useState<string | null>(null);
    const [error, setError] = React.useState('');
    const [section, setSection] = React.useState<TSection>(readSection);
    const [testing, setTesting] = React.useState<TDeltaprimeBot | null>(null);
    const closeTest = React.useCallback(() => setTesting(null), []);
    const chooseSection = (next: TSection) => {
        setSection(next);
        try {
            window.sessionStorage.setItem(SECTION_KEY, next);
        } catch {
            /* storage blocked */
        }
    };

    const openBot = async (bot: TDeltaprimeBot) => {
        if (loading_id) return;
        setLoadingId(bot.id);
        setError('');
        try {
            await loadBotIntoBuilder(await bot.loadXml(), bot.name);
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
            {error && (
                <p className='deltaprime-bots__error' role='alert'>
                    {error}
                </p>
            )}
            <div className='deltaprime-bots__sections' role='tablist' aria-label='Deltaprime bots'>
                {SECTIONS.map(({ id, label }) => (
                    <button
                        key={id}
                        type='button'
                        role='tab'
                        id={`deltaprime-bots-tab-${id}`}
                        aria-selected={section === id}
                        aria-controls={`deltaprime-bots-panel-${id}`}
                        className={`deltaprime-bots__section${section === id ? ' deltaprime-bots__section--active' : ''}`}
                        onClick={() => chooseSection(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <div
                className='deltaprime-bots__list'
                role='tabpanel'
                id={`deltaprime-bots-panel-${section}`}
                aria-labelledby={`deltaprime-bots-tab-${section}`}
            >
                {BOT_LISTS[section].map(bot => (
                    <article key={bot.id} className='deltaprime-bots__card'>
                        <span className='deltaprime-bots__badge'>{bot.badge}</span>
                        <header className='deltaprime-bots__header'>
                            <RobotIcon />
                            <h3 className='deltaprime-bots__name'>{bot.name}</h3>
                        </header>
                        <div className='deltaprime-bots__stars' aria-label='Rated 5 out of 5'>
                            {[0, 1, 2, 3, 4].map(index => (
                                <StarIcon key={index} />
                            ))}
                        </div>
                        <p className='deltaprime-bots__description'>{bot.description}</p>
                        <button
                            type='button'
                            className='deltaprime-bots__load'
                            onClick={() => openBot(bot)}
                            disabled={loading_id !== null}
                            aria-busy={loading_id === bot.id}
                            aria-label={`Load ${bot.name}`}
                        >
                            {loading_id === bot.id ? (
                                <Localize i18n_default_text='Loading…' />
                            ) : (
                                <Localize i18n_default_text='Load bot' />
                            )}
                        </button>
                        <button
                            type='button'
                            className='deltaprime-bots__test'
                            onClick={() => setTesting(bot)}
                            disabled={loading_id !== null}
                            aria-label={`Test ${bot.name} on past ticks`}
                        >
                            <Localize i18n_default_text='Test on past ticks' />
                        </button>
                    </article>
                ))}
            </div>
            {testing && <PastTicksTest key={testing.id} bot={testing} onClose={closeTest} />}
        </div>
    );
});

export default DeltaprimeBots;
