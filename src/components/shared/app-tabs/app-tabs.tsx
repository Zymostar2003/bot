import React from 'react';
import classNames from 'classnames';
import { AppIcon, TAppIconName } from '@/components/shared/app-icon';
import './app-tabs.scss';

// Compact tab bar shared by the in-page tab switchers. The default look puts every label on one
// baseline above a hairline and marks the active tab with a blue underline; on phones the icon
// sits above the label so all tabs fit in one row. The `chips` variant instead shows each tab
// as a small rounded card (icon, then label) like a browser's search bar, and fills the active
// one purple.
// `icon` is optional: chips without one show just the label.
export type TAppTab<T extends string> = { key: T; icon?: TAppIconName; label: string };

type TAppTabsProps<T extends string> = {
    tabs: TAppTab<T>[];
    active: T;
    onChange: (key: T) => void;
    className?: string;
    stacked?: boolean;
    variant?: 'underline' | 'chips';
};

const AppTabs = <T extends string>({
    tabs,
    active,
    onChange,
    className,
    stacked = true,
    variant = 'underline',
}: TAppTabsProps<T>) => (
    <div
        className={classNames(
            'app-tabs',
            { 'app-tabs--stacked': stacked && variant === 'underline', 'app-tabs--chips': variant === 'chips' },
            className
        )}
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
                {tab.icon && (
                    <AppIcon name={tab.icon} size={variant === 'chips' ? 13 : 16} className='app-tabs__icon' />
                )}
                <span className='app-tabs__label'>{tab.label}</span>
            </button>
        ))}
    </div>
);

export default AppTabs;
