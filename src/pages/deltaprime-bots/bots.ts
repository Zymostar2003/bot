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
        // Over 2, entered only after the last two digits were both 2 or below; Over 4 to recover a loss.
        id: 'over-two-recovery',
        name: 'Over 2 Recovery',
        description: 'Over 2 with Over 4 recovery',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-two-recovery.xml').then(module => module.default),
    },
    {
        // Buys Over and Under on the same tick ("Purchase two at the same time"): Over 5 + Under 4 by default.
        id: 'over-under-pair',
        name: 'Over/Under Pair',
        description: 'Over and Under on one tick',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-under-pair.xml').then(module => module.default),
    },
];

// The Normal bots never buy on every tick: after each trade they let as many ticks pass as the contract lasts, then
// buy on the next one (1-tick contracts skip 1 tick, 2-tick contracts skip 2, …). Their Duration (ticks) variable
// sets both the contract length and the skip.
export const NORMAL_BOTS: TDeltaprimeBot[] = [
    {
        id: 'normal-over-under-recovery',
        name: 'Over/Under Recovery',
        description: 'Over/Under with your recovery',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/normal-over-under-recovery.xml').then(module => module.default),
    },
    {
        id: 'normal-general-tick-skip',
        name: 'General Tick Skip',
        description: 'Any trade, skips ticks',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/normal-general-tick-skip.xml').then(module => module.default),
    },
    {
        id: 'normal-even-odd-switcher',
        name: 'Even/Odd Switcher',
        description: 'Even/Odd, switches on loss',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/normal-even-odd-switcher.xml').then(module => module.default),
    },
];
