// Rise/Fall on ticks, as Deriv settles it: the entry spot is locked at the entry tick (T0), the next N ticks are
// counted (T1..TN) and the exit spot TN is compared with the entry spot, never with the tick just before it.
//
//   CALL (Rise)  wins when exit > entry        PUT (Fall)  wins when exit < entry
//   CALLE        wins when exit >= entry       PUTE        wins when exit <= entry   ("Allow equals")
//
// A tie (exit === entry) loses plain Rise/Fall. Digit contracts are settled by the exit tick's last digit and
// have nothing to do with this module.

type TRiseFallContract = 'CALL' | 'PUT' | 'CALLE' | 'PUTE';
type TRiseFallOutcome = 'won' | 'lost';

const DECIDE: Record<TRiseFallContract, (entry: number, exit: number) => boolean> = {
    CALL: (entry, exit) => exit > entry,
    PUT: (entry, exit) => exit < entry,
    CALLE: (entry, exit) => exit >= entry,
    PUTE: (entry, exit) => exit <= entry,
};

export const isRiseFallContract = (contract_type: unknown): contract_type is TRiseFallContract =>
    typeof contract_type === 'string' && Object.prototype.hasOwnProperty.call(DECIDE, contract_type);

/**
 * The result of a Rise/Fall contract from its entry spot (T0) and exit spot (TN), or null when either price is
 * missing or the contract isn't Rise/Fall. Pass `pip` to compare the prices as Deriv shows them.
 */
export const riseFallOutcome = (
    contract_type: unknown,
    entry: number | string | null | undefined,
    exit: number | string | null | undefined,
    pip?: number
): TRiseFallOutcome | null => {
    if (!isRiseFallContract(contract_type)) return null;
    if (entry === null || entry === undefined || exit === null || exit === undefined) return null;
    const round = (n: number | string) => (Number.isInteger(pip) ? Number(Number(n).toFixed(pip)) : Number(n));
    const e = round(entry);
    const x = round(exit);
    if (!Number.isFinite(e) || !Number.isFinite(x)) return null;
    return DECIDE[contract_type](e, x) ? 'won' : 'lost';
};

/** The exit tick of an N-tick contract whose entry tick is ticks[entry_index]: ticks[entry_index + N]. */
export const exitTickAfter = <T>(ticks: readonly T[], entry_index: number, tick_count: number): T | undefined =>
    entry_index >= 0 && tick_count >= 1 ? ticks[entry_index + tick_count] : undefined;

/**
 * The N-tick moves of a price series, as N-tick Rise/Fall contracts would have seen them: sign(price[i + N] −
 * price[i]), +1 up, −1 down, 0 flat (a flat result loses both Rise and Fall). The windows don't overlap and end at
 * the newest price, so each sample is a separate contract and the newest one is last. N = 1 gives the one-tick
 * moves.
 */
export const nTickMoves = (prices: readonly number[], tick_count = 1): number[] => {
    const n = Math.max(1, Math.floor(tick_count) || 1);
    const moves: number[] = [];
    for (let exit = prices.length - 1; exit - n >= 0; exit -= n) moves.push(Math.sign(prices[exit] - prices[exit - n]));
    return moves.reverse();
};

/**
 * A tick history as N-tick Rise/Fall contracts would have seen it: every N-th tick back from the newest (each one an
 * exit tick TN), with `diff` set to its move from the tick N before it (the entry T0), oldest first. Like nTickMoves
 * the windows don't overlap, so each entry is a separate contract and the newest one is last. N = 1 keeps every tick
 * but the first, with its one-tick move.
 */
export const nTickHistory = <T extends { price: number; diff: number }>(history: readonly T[], tick_count = 1): T[] => {
    const n = Math.max(1, Math.floor(tick_count) || 1);
    const out: T[] = [];
    for (let exit = history.length - 1; exit - n >= 0; exit -= n)
        out.push({ ...history[exit], diff: history[exit].price - history[exit - n].price });
    return out.reverse();
};

/** The tick count of a duration, or null when it isn't in ticks. */
export const tickDuration = (duration: unknown, duration_unit: unknown): number | null => {
    if (duration_unit !== 't') return null;
    const n = Number(duration);
    return Number.isInteger(n) && n >= 1 ? n : null;
};

/**
 * The tick duration a bot's trade options are set to, read from its workspace XML (Duration type "Ticks" and a
 * plain number for Duration), or null when it is in another unit or not a plain number.
 */
export const tickDurationFromXml = (xml: string | null | undefined): number | null => {
    if (!xml) return null;
    const unit = /<field name="DURATIONTYPE_LIST">([^<]*)<\/field>/.exec(xml)?.[1];
    const input = /<value name="DURATION">([\s\S]*?)<\/value>/.exec(xml)?.[1] ?? '';
    // A block plugged in over the shadow decides the value: only a plain number can be read here.
    const block = /<block type="([^"]*)"[^>]*>\s*<field name="NUM">([^<]*)<\/field>/.exec(input);
    const shadow = /<shadow type="math_number[^"]*"[^>]*>\s*<field name="NUM">([^<]*)<\/field>/.exec(input);
    if (/<block /.test(input) && !block?.[1].startsWith('math_number')) return null;
    const value = block ? block[2] : shadow?.[1];
    return tickDuration(value, unit);
};
