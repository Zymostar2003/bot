// The bots shown on the Deltaprime Bots tab. Each XML file is bundled as text
// (raw-loader) and only downloaded when the user opens that bot.
export type TDeltaprimeBot = {
    id: string;
    name: string;
    /** What the bot does, in at most 30 characters (no settings or numbers). */
    description: string;
    /** Corner ribbon text, e.g. PREMIUM or FREE. */
    badge: string;
    loadXml: () => Promise<string>;
};

export const DELTAPRIME_BOTS: TDeltaprimeBot[] = [
    {
        id: 'universal-risk-manager',
        name: 'Universal Risk Manager',
        description: 'Risk manager for all markets',
        badge: 'PREMIUM',
        loadXml: () => import('@/xml/deltaprime/universal-risk-manager.xml').then(module => module.default),
    },
    // The bots below are standalone: Scanner and Agent only ever open the
    // Universal Risk Manager (by its id), so keep that one first and unchanged.
    {
        id: 'parity-streak-reversal',
        name: 'Parity Streak Reversal',
        description: 'Even/Odd after a 3-digit run',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/parity-streak-reversal.xml').then(module => module.default),
    },
    {
        id: 'over-one-recovery',
        name: 'Over 1 Recovery',
        description: 'Over 1 with Over 4 recovery',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-one-recovery.xml').then(module => module.default),
    },
    {
        id: 'tick-momentum',
        name: 'Tick Momentum',
        description: 'Rise/Fall on 3-tick momentum',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/tick-momentum.xml').then(module => module.default),
    },
    {
        id: 'cold-digit-differs',
        name: 'Cold Digit Differs',
        description: 'Differs on the coldest digit',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/cold-digit-differs.xml').then(module => module.default),
    },
];
