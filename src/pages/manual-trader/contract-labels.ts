// Contract names for position cards, ported from DTrader's getTradeTypeName / isHighLow
// (packages/shared/src/utils/contract and utils/shortcode in the DTrader template).

// Rise/Fall and Higher/Lower are both CALL/PUT: the shortcode's barrier says which (S0P = at the
// entry spot = Rise/Fall).
export const isHighLow = (shortcode = '') => {
    const barrier = shortcode.split('_').find(part => /^S-?\d+P$/.test(part));
    return !!barrier && barrier !== 'S0P';
};

const NAMES: Record<string, [string, string]> = {
    CALL: ['Rise', 'Higher'],
    PUT: ['Fall', 'Lower'],
    ONETOUCH: ['Touch', 'Touch'],
    NOTOUCH: ['No Touch', 'No Touch'],
    DIGITMATCH: ['Matches', 'Matches'],
    DIGITDIFF: ['Differs', 'Differs'],
    DIGITEVEN: ['Even', 'Even'],
    DIGITODD: ['Odd', 'Odd'],
    DIGITOVER: ['Over', 'Over'],
    DIGITUNDER: ['Under', 'Under'],
};

export const getContractName = (contract_type: string, shortcode = '') => {
    const names = NAMES[contract_type.toUpperCase()];
    if (!names) return contract_type;
    return names[isHighLow(shortcode) ? 1 : 0];
};

// "3/5 ticks", "4m 10s", or '' when the contract has no known expiry.
export const getRemaining = (
    position: { tick_count?: number; ticks_passed?: number; date_expiry?: number },
    now_seconds: number
) => {
    if (position.tick_count)
        return `${Math.min(position.ticks_passed ?? 0, position.tick_count)}/${position.tick_count} ticks`;
    if (!position.date_expiry) return '';
    const left = Math.max(0, position.date_expiry - now_seconds);
    const h = Math.floor(left / 3600);
    const m = Math.floor((left % 3600) / 60);
    const s = left % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
};
