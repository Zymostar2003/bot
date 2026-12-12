import { TParity } from './even-odd-signal';

export type TDigitContract = 'DIGITEVEN' | 'DIGITODD' | 'DIGITOVER' | 'DIGITUNDER' | 'DIGITMATCH' | 'DIGITDIFF';

export const TRADE_TYPE_OF: Record<TDigitContract, 'evenodd' | 'overunder' | 'matchesdiffers'> = {
    DIGITEVEN: 'evenodd',
    DIGITODD: 'evenodd',
    DIGITOVER: 'overunder',
    DIGITUNDER: 'overunder',
    DIGITMATCH: 'matchesdiffers',
    DIGITDIFF: 'matchesdiffers',
};

// Contracts that need a digit (the "barrier", shown as Prediction in Bot Builder).
export const needsBarrier = (contract: TDigitContract) => TRADE_TYPE_OF[contract] !== 'evenodd';

export type TDigitBotSettings = {
    contract: TDigitContract;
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
        let inner = body.replace(/<mutation[^>]*\/>/, '').replace(/<value name="PREDICTION">[\s\S]*?<\/value>/, '');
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
// stop loss are left for the user to change.
export const configureDigitBot = (
    xml: string,
    { contract, barrier = null, symbol, market, submarket }: TDigitBotSettings
): string => {
    let out = xml;
    out = setField(out, 'MARKET_LIST', market);
    out = setField(out, 'SUBMARKET_LIST', submarket);
    out = setField(out, 'SYMBOL_LIST', symbol);
    out = setField(out, 'TRADETYPECAT_LIST', 'digits');
    out = setField(out, 'TRADETYPE_LIST', TRADE_TYPE_OF[contract]);
    out = setField(out, 'TYPE_LIST', contract);
    out = setField(out, 'PURCHASE_LIST', contract);
    out = setPrediction(out, needsBarrier(contract) && barrier !== null ? barrier : null);
    return out;
};

export type TEvenOddBotSettings = Omit<TDigitBotSettings, 'contract' | 'barrier'> & { side: TParity };

export const configureEvenOddBot = (xml: string, { side, ...rest }: TEvenOddBotSettings): string =>
    configureDigitBot(xml, { ...rest, contract: side === 'EVEN' ? 'DIGITEVEN' : 'DIGITODD' });
