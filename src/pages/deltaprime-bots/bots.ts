// The bots shown on the Deltaprime Bots tab. Each XML file is bundled as text
// (raw-loader) and only downloaded when the user opens that bot.
export type TDeltaprimeBot = {
    id: string;
    name: string;
    description: string;
    tags: string[];
    /** Corner ribbon text, e.g. PREMIUM or FREE. */
    badge: string;
    loadXml: () => Promise<string>;
};

export const DELTAPRIME_BOTS: TDeltaprimeBot[] = [
    {
        id: 'universal-risk-manager',
        name: 'Universal Risk Manager',
        description:
            'Rise/Fall on Volatility 10. Trades Rise, Rise, Fall, Fall in turn and doubles the stake after a loss. Resets after 3 losses in a row. Stops at 3 USD profit or 6 USD loss.',
        tags: ['Rise/Fall', 'Volatility 10', 'Martingale'],
        badge: 'PREMIUM',
        loadXml: () => import('@/xml/deltaprime/universal-risk-manager.xml').then(module => module.default),
    },
];
