import React from 'react';
import classNames from 'classnames';
import { AppIcon, TAppIconName } from '@/components/shared/app-icon';
import './app-tabs.scss';

// Compact, borderless tab bar shared by the in-page tab switchers (Scanner filters, Digit
// Psychology, Tools). Every label sits on one baseline above a hairline, and the active tab
// is marked by a blue underline. On phones the icon sits above the label so all tabs fit in
// one row; on wider screens they sit side by side.
export type TAppTab<T extends string> = { key: T; icon: TAppIconName; label: string };

type TAppTabsProps<T extends string> = {
    tabs: TAppTab<T>[];
    active: T;
    onChange: (key: T) => void;
    className?: string;
    stacked?: boolean;
};

const AppTabs = <T extends string>({ tabs, active, onChange, className, stacked = true }: TAppTabsProps<T>) => (
    <div
        className={classNames('app-tabs', { 'app-tabs--stacked': stacked }, className)}
        role='tablist'
        style={{ '--app-tabs-count': tabs.length } as React.CSSProperties}
    >
        {tabs.map(tab => (
            <button
                key={tab.key}
                type='button'
                role='tab'
                aria-selected={active === tab.key}
                className={classNames('app-tabs__tab', { 'app-tabs__tab--active': active === tab.key })}
                onClick={() => onChange(tab.key)}
            >
                <AppIcon name={tab.icon} size={16} className='app-tabs__icon' />
                <span className='app-tabs__label'>{tab.label}</span>
            </button>
        ))}
    </div>
);

export default AppTabs;
