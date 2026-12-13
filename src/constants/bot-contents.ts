type TTabsTitle = {
    [key: string]: string | number;
};

type TDashboardTabIndex = {
    [key: string]: number;
};

export const tabs_title: TTabsTitle = Object.freeze({
    WORKSPACE: 'Workspace',
    CHART: 'Chart',
});

export const DBOT_TABS: TDashboardTabIndex = Object.freeze({
    DASHBOARD: 0,
    BOT_BUILDER: 1,
    DELTAPRIME_BOTS: 2,
    CHART: 3,
    TUTORIAL: 4,
    TRADINGVIEW: 5,
    SIGNAL_ENGINE: 6,
    SMART_ANALYSIS: 7,
    SCANNER: 8,
    AGENT: 9,
    COPY_TRADING: 10,
    MANUAL_TRADER: 11,
    DTRADER: 12,
    RISK_CALCULATOR: 13,
});

export const MAX_STRATEGIES = 10;

export const TAB_IDS = [
    'id-dbot-dashboard',
    'id-bot-builder',
    'id-deltaprime-bots',
    'id-charts',
    'id-tutorials',
    'id-tradingview',
    'id-signal-engine',
    'id-smart-analysis',
    'id-scanner',
    'id-agent',
    'id-copy-trading',
    'id-manual-trader',
    'id-dtrader',
    'id-risk-calculator',
];

export const DEBOUNCE_INTERVAL_TIME = 500;
