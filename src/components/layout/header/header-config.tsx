import { ReactNode } from 'react';
import { standalone_routes } from '@/components/shared';
import { LegacyCashierIcon as CashierLogo, LegacyReportsIcon as ReportsLogo } from '@deriv/quill-icons/Legacy';
import { localize } from '@deriv-com/translations';

type MenuItemsConfig = {
    as: 'a' | 'button';
    href: string;
    icon: ReactNode;
    label: string;
};

export const MenuItems: MenuItemsConfig[] = [
    {
        as: 'a',
        href: standalone_routes.cashier,
        icon: <CashierLogo iconSize='xs' />,
        label: localize('Cashier'),
    },
    {
        as: 'a',
        href: standalone_routes.reports,
        icon: <ReportsLogo iconSize='xs' />,
        label: localize('Reports'),
    },
];
