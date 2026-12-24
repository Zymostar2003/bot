import { TParity } from './even-odd-signal';

export type TDigitContract = 'DIGITEVEN' | 'DIGITODD' | 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF';

const TRADE_TYPE_OF: Record<TDigitContract, 'evenodd' | 'overunder' | 'matchesdiffers'> = {
    DIGITEVEN: 'evenodd',
    DIGITODD: 'evenodd',
    DIGITOVER: 'overunder',
    DIGITUNDER: 'overunder',
    DIGITMATCH: 'matchesdiffers',
    DIGITDIFF: 'matchesdiffers',
};

// Contracts that need a digit (the "barrier", shown as Prediction in Bot Builder).
const needsBarrier = (contract: TDigitContract) => TRADE_TYPE_OF[contract] !== 'evenodd';

// The Universal Risk Manager also trades Rise/Fall, which the Scanner can pick (the bot ships buying Rise Equals
// and Fall Equals: setting a contract sets its trade type as well).
export type TBotContract = TDigitContract | 'CALL' | 'PUT';
const isRiseFall = (contract: TBotContract): contract is 'CALL' | 'PUT' => contract === 'CALL' || contract === 'PUT';

type TDigitBotSettings = {
    contract: TBotContract;
    /** The digit for Over/Under and Matches/Differs; ignored for Even/Odd. */
    barrier?: number | null;
    symbol: string;
    market: string;
    submarket: string;
};

const setField = (xml: string, name: string, value: string) =>
    xml.replace(new RegExp(`(<field name="${name}">)[^<]*(</field>)`, 'g'), `$1${value}$2`);

// Gives the trade options block a Prediction input holding `digit`, or removes it.
const setPrediction = (xml: string, digit: number | null) => {
    const opening = /(<block type="trade_definition_tradeoptions"[^>]*>)([\s\S]*?)(<\/block>\s*<\/statement>)/;
    return xml.replace(opening, (_match, open: string, body: string, close: string) => {
        // A saved workspace writes the mutation as <mutation …></mutation>; the bot file as <mutation …/>.
        let inner = body
            .replace(/<mutation[^>]*\/>|<mutation[^>]*>\s*<\/mutation>/, '')
            .replace(/<value name="PREDICTION">[\s\S]*?<\/value>/, '');
        const mutation = `<mutation has_first_barrier="false" has_second_barrier="false" has_prediction="${digit !== null}"/>`;
        if (digit !== null) {
            const prediction = `<value name="PREDICTION"><shadow type="math_number_positive"><field name="NUM">${digit}</field></shadow></value>`;
            inner = inner.replace(/(<value name="DURATION">[\s\S]*?<\/value>)/, `$1${prediction}`);
        }
        return `${open}${mutation}${inner}${close}`;
    });
};

// The Universal Risk Manager bot, set up for one digit contract: trades it on the given asset, with
// the contract type set to that contract (not "Both") and every purchase buying it. Over/Under and
// Matches/Differs also get the barrier digit as the Prediction. Stake, martingale, take profit and
// stop loss are left for the user to change: everything outside the trade type is kept as it is in
// `xml`, so passing the user's own workspace keeps their Run once at start values.
export const configureDigitBot = (
    xml: string,
    { contract, barrier = null, symbol, market, submarket }: TDigitBotSettings
): string => {
    let out = xml;
    out = setField(out, 'MARKET_LIST', market);
    out = setField(out, 'SUBMARKET_LIST', submarket);
    out = setField(out, 'SYMBOL_LIST', symbol);
    const rise_fall = isRiseFall(contract);
    out = setField(out, 'TRADETYPECAT_LIST', rise_fall ? 'callput' : 'digits');
    out = setField(out, 'TRADETYPE_LIST', rise_fall ? 'callput' : TRADE_TYPE_OF[contract]);
    out = setField(out, 'TYPE_LIST', contract);
    out = setField(out, 'PURCHASE_LIST', contract);
    out = setPrediction(out, !rise_fall && needsBarrier(contract) && barrier !== null ? barrier : null);
    return out;
};

type TEvenOddBotSettings = Omit<TDigitBotSettings, 'contract' | 'barrier'> & { side: TParity };

export const configureEvenOddBot = (xml: string, { side, ...rest }: TEvenOddBotSettings): string =>
    configureDigitBot(xml, { ...rest, contract: side === 'EVEN' ? 'DIGITEVEN' : 'DIGITODD' });

const variableNames = (xml: string) =>
    new Set(Array.from(xml.matchAll(/<variable\b[^>]*>([^<]*)<\/variable>/g), m => m[1].trim()));

// True when `current` (the Bot Builder workspace) is the bot in `template`, judged by its variables:
// every variable of the template is there. Setting up a signal then edits the user's copy, keeping the
// stake, martingale, take profit and stop loss they typed, instead of loading the template's values.
export const isSameBot = (current: string | null | undefined, template: string) => {
    if (!current || !/<block\b[^>]*type="trade_definition_tradeoptions"/.test(current)) return false;
    const wanted = variableNames(template);
    if (!wanted.size) return false;
    const have = variableNames(current);
    return Array.from(wanted).every(name => have.has(name));
};
