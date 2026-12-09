import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { TScannerFilterTab } from '@/utils/scanner/types';
import { localize } from '@deriv-com/translations';
import { useScannerStore } from '../use-scanner-store';
import { IconAll, IconEvenOdd, IconMatchDiffer, IconOverUnder, IconRiseFall } from './scanner-icons';

// Filter-tab switcher — reuses the icon+label button visual pattern established by Signal
// Engine's own tab switcher (src/pages/signal-engine/signal-engine.tsx's TABS array +
// .signal-engine__tab, dbot design tokens for the active accent colour) but is its own
// scanner-scoped component/markup, not an import of Signal Engine's. Faithful port of the
// reference's per-tab ctsFilter passed to window._scout.scanFor (reference lines
// 22981-22990) — see FILTER_TAB_CONTRACT_TYPES.
type TTab = {
    key: TScannerFilterTab;
    Icon: (props: { size?: number; className?: string }) => React.ReactElement;
    label: string;
    accent: string;
};

// Built on render so labels follow the current language.
const getTabs = (): TTab[] => [
    { key: 'all', Icon: IconAll, label: localize('All'), accent: 'var(--text-prominent)' },
    { key: 'eo', Icon: IconEvenOdd, label: localize('Even/Odd'), accent: 'var(--status-warning)' },
    {
        key: 'ou',
        Icon: IconOverUnder,
        label: localize('Over/Under'),
        accent: 'var(--status-danger)',
    },
    {
        key: 'rf',
        Icon: IconRiseFall,
        label: localize('Rise/Fall'),
        accent: 'var(--status-success)',
    },
    {
        key: 'md',
        Icon: IconMatchDiffer,
        label: localize('Match/Differ'),
        accent: 'var(--status-info)',
    },
];

// Lets a narrow segment wrap 'Match/Differ' after the slash instead of mid-word.
const withSlashBreaks = (label: string) =>
    label.split('/').map((part, i, parts) => (
        <React.Fragment key={`${i}-${part}`}>
            {part}
            {i < parts.length - 1 && (
                <>
                    /<wbr />
                </>
            )}
        </React.Fragment>
    ));

const ScannerTabs = observer(() => {
    const scanner_store = useScannerStore();
    const { active_tab, setActiveTab } = scanner_store;

    return (
        <div className='scanner__tabs' role='tablist'>
            {getTabs().map(tab => (
                <button
                    key={tab.key}
                    type='button'
                    role='tab'
                    aria-selected={active_tab === tab.key}
                    className={classNames('scanner__tab', { 'scanner__tab--active': active_tab === tab.key })}
                    style={{ '--scanner-tab-accent': tab.accent } as React.CSSProperties}
                    onClick={() => setActiveTab(tab.key)}
                >
                    <tab.Icon size={18} className='scanner__tab-icon' />
                    <span className='scanner__tab-label'>{withSlashBreaks(tab.label)}</span>
                </button>
            ))}
        </div>
    );
});

export default ScannerTabs;
