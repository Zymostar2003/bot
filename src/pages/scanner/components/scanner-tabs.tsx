import { observer } from 'mobx-react-lite';
import AppTabs, { TAppTab } from '@/components/shared/app-tabs';
import { TScannerFilterTab } from '@/utils/scanner/types';
import { localize } from '@deriv-com/translations';
import { useScannerStore } from '../use-scanner-store';

// Contract-type filter tabs. Faithful port of the reference's per-tab ctsFilter passed to
// window._scout.scanFor (reference lines 22981-22990) — see FILTER_TAB_CONTRACT_TYPES.
// Labels are built on render so they follow the current language.
const getTabs = (): TAppTab<TScannerFilterTab>[] => [
    { key: 'all', icon: 'all', label: localize('All') },
    { key: 'eo', icon: 'hash', label: localize('Even/Odd') },
    { key: 'ou', icon: 'arrows-up-down', label: localize('Over/Under') },
    { key: 'rf', icon: 'trend-up', label: localize('Rise/Fall') },
    { key: 'md', icon: 'target', label: localize('Match/Differ') },
];

const ScannerTabs = observer(() => {
    const { active_tab, setActiveTab } = useScannerStore();

    return (
        <AppTabs
            className='scanner__tabs'
            variant='chips'
            tabs={getTabs()}
            active={active_tab}
            onChange={setActiveTab}
        />
    );
});

export default ScannerTabs;
