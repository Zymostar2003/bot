import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import { useStore } from '@/hooks/useStore';
import { Localize } from '@deriv-com/translations';

// Faithful port of #sa-view-toggle / saSetView (reference: index-335-black-bars.html, lines
// 4538-4580 markup, 10908-10924 logic) — switches between the Digit Stats, Atoms (digits gaining and losing share) and Last 50 views, plus the Pattern
// test (does candle movement predict the next digit?).
const ViewToggle = observer(() => {
    const { smart_analysis } = useStore();
    const { active_view, setActiveView } = smart_analysis;

    return (
        <div className='smart-analysis-view-toggle' role='tablist'>
            <button
                type='button'
                role='tab'
                aria-selected={active_view === 'digits'}
                className={classNames('smart-analysis-view-toggle__tab', {
                    'smart-analysis-view-toggle__tab--active': active_view === 'digits',
                })}
                onClick={() => setActiveView('digits')}
            >
                <AppIcon name='bar-chart' className='icon-text__icon' />
                <Localize i18n_default_text='Digit Stats' />
            </button>
            <button
                type='button'
                role='tab'
                aria-selected={active_view === 'atoms'}
                className={classNames('smart-analysis-view-toggle__tab', {
                    'smart-analysis-view-toggle__tab--active': active_view === 'atoms',
                })}
                onClick={() => setActiveView('atoms')}
            >
                <AppIcon name='arrows-up-down' className='icon-text__icon' />
                <Localize i18n_default_text='Atoms' />
            </button>
            <button
                type='button'
                role='tab'
                aria-selected={active_view === 'worm'}
                className={classNames('smart-analysis-view-toggle__tab', {
                    'smart-analysis-view-toggle__tab--active': active_view === 'worm',
                })}
                onClick={() => setActiveView('worm')}
            >
                <AppIcon name='trend-up' className='icon-text__icon' color='var(--status-success)' />
                <Localize i18n_default_text='Last 50' />
            </button>
            <button
                type='button'
                role='tab'
                aria-selected={active_view === 'tester'}
                className={classNames('smart-analysis-view-toggle__tab', {
                    'smart-analysis-view-toggle__tab--active': active_view === 'tester',
                })}
                onClick={() => setActiveView('tester')}
            >
                <AppIcon name='check-circle' className='icon-text__icon' />
                <Localize i18n_default_text='Pattern test' />
            </button>
        </div>
    );
});

export default ViewToggle;
