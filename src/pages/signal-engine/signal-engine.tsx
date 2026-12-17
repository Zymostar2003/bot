import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import RiseFallPanel from './components/rise-fall-panel';
import RiseFallTrade from './components/rise-fall-trade';
import SignalEngineToolbar from './components/signal-engine-toolbar';
import './signal-engine.scss';

// Faithful port of the reference's Rise/Fall view (index-335-black-bars.html, lines
// 12146-12156, 12234-12248) — Signal Engine used to also host Over/Under and Even/Odd as
// internal tabs here, but those were split out into their own "Digit Psychology" dashboard
// tab (src/pages/digit-psychology), so this page is Rise/Fall only now and no longer needs
// its own tab switcher. Over/Under and Even/Odd's panels still read live tick data from THIS
// store (signal_engine) rather than a separate one — see digit-psychology.tsx's header
// comment for why.
const SignalEngine = observer(() => {
    // Desktop: the run panel (Summary / Transactions / Journal) opens on this tab too; leave its column free.
    const { run_panel } = useStore();
    return (
        <div className={classNames('signal-engine', { 'signal-engine--run-panel-open': run_panel.is_drawer_open })}>
            <div className='signal-engine__body'>
                <aside className='signal-engine__sidebar'>
                    <SignalEngineToolbar />
                    <RiseFallTrade />
                </aside>
                <main className='signal-engine__main'>
                    <RiseFallPanel />
                </main>
            </div>
        </div>
    );
});

export default SignalEngine;
