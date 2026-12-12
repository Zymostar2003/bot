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
    TRADE_SETUP: 9,
    AGENT: 10,
    COPY_TRADING: 11,
    MANUAL_TRADER: 12,
    DTRADER: 13,
    RISK_CALCULATOR: 14,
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
    'id-trade-setup',
    'id-agent',
    'id-copy-trading',
    'id-manual-trader',
    'id-dtrader',
    'id-risk-calculator',
];

export const DEBOUNCE_INTERVAL_TIME = 500;
