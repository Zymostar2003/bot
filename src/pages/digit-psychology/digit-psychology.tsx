import React from 'react';
import { observer } from 'mobx-react-lite';
import AppTabs, { TAppTab } from '@/components/shared/app-tabs';
import SelectNative from '@/components/shared_ui/select-native';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';
import EvenOddPanel from './components/even-odd-panel';
import OverUnderPanel from './components/over-under-panel';
import './digit-psychology.scss';

// New dashboard tab — Over/Under and Even/Odd used to live as internal tabs inside Signal
// Engine (index-335-black-bars.html's #bnav-ou/#bnav-eo); split out here into their own tab
// so Signal Engine could become a focused Rise/Fall + chart page. Deliberately reuses
// SignalEngineStore rather than a new store of its own: full_history/symbol/active_barrier/
// active_dir/ou_gating/eo_gating were already all there, tied to the SAME live tick
// subscription Signal Engine's own Rise/Fall view uses — giving this page its own store
// would mean either duplicating that subscription (double the WS traffic for the same
// symbol) or the two pages drifting out of sync on which asset they're showing. Asset
// switches made here are visible in Signal Engine too, and vice versa, which is the correct
// behaviour, not a side effect to work around: both are reading live data for the same
// selected market.
// Labels are built on render so they follow the current language.
const getTabs = (): TAppTab<'ou' | 'eo'>[] => [
    { key: 'ou', icon: 'arrows-up-down', label: localize('Over/Under') },
    { key: 'eo', icon: 'hash', label: localize('Even/Odd') },
];

const DigitPsychology = observer(() => {
    const { signal_engine } = useStore();
    const { symbol, symbol_options, setSymbol, active_tab, setActiveTab } = signal_engine;

    return (
        <div className='digit-psychology'>
            <div className='digit-psychology__body'>
                <aside className='digit-psychology__sidebar'>
                    <SelectNative
                        className='digit-psychology__asset-select'
                        list_items={symbol_options}
                        value={symbol}
                        should_show_empty_option={false}
                        placeholder={localize('Asset')}
                        onChange={e => setSymbol(e.target.value)}
                    />
                    <AppTabs
                        className='digit-psychology__tabs'
                        tabs={getTabs()}
                        active={active_tab}
                        onChange={setActiveTab}
                        stacked={false}
                    />
                </aside>
                <main className='digit-psychology__main'>
                    {active_tab === 'ou' && <OverUnderPanel />}
                    {active_tab === 'eo' && <EvenOddPanel />}
                </main>
            </div>
        </div>
    );
});

export default DigitPsychology;
