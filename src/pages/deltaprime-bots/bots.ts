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
    // They are named by number (Bot 1, Bot 2, …); the description says what each one trades.
    {
        // Parity Streak Reversal: Even/Odd against a run of three same-parity digits.
        id: 'parity-streak-reversal',
        name: 'Bot 1',
        description: 'Even/Odd after a 3-digit run',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/parity-streak-reversal.xml').then(module => module.default),
    },
    {
        // Over 2, entered once the last two digits are 2 or below; Over 4 to recover a loss. Each wait is as many
        // digits as its barrier: Entry and Recovery Wait Digits follow Entry and Recovery Prediction. The first
        // recovery buys straight after the lost Over 2. After a lost Over 4 it pauses: the two digits it lost on
        // count, so it waits for the next two ticks (Recovery Pause Ticks), then buys the next Over 4 on the fifth
        // tick, at the stake it paused with, if all four are 4 or below; after a digit above 4, once four in a row
        // are. The journal shows the pause and the digits it bought on. If that one loses too, it starts over at the
        // first stake.
        id: 'over-two-recovery',
        name: 'Bot 2',
        description: 'Over 2 with Over 4 recovery',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-two-recovery.xml').then(module => module.default),
    },
    {
        // Buys Over and Under on the same tick ("Purchase two at the same time"): Over 5 + Under 4 by default.
        id: 'over-under-pair',
        name: 'Bot 3',
        description: 'Over and Under on one tick',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-under-pair.xml').then(module => module.default),
    },
    {
        // Bot 2 with a changing contract length: before every trade its Choose Ticks function replays the last
        // 20 ticks and uses 1 or 2 ticks, whichever the next trade would have won more often (1 on a tie): Over 2
        // after a low digit, or, after a loss, the Over 4 recovery after a digit above 2, which it waits for.
        // It doesn't trade while the last 20 ticks hold a run of 4 or more digits at 2 or below.
        id: 'over-two-tick-switch',
        name: 'Bot 4',
        description: 'Over 2, picks 1 or 2 ticks',
        badge: 'NEW',
        loadXml: () => import('@/xml/deltaprime/over-two-tick-switch.xml').then(module => module.default),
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
