import { TParity } from './even-odd-signal';

export type TEvenOddBotSettings = {
    side: TParity;
    symbol: string;
    market: string;
    submarket: string;
};

const setField = (xml: string, name: string, value: string) =>
    xml.replace(new RegExp(`(<field name="${name}">)[^<]*(</field>)`, 'g'), `$1${value}$2`);

// The Universal Risk Manager bot, set up for an Even/Odd signal: trades Digits > Even/Odd on the given
// asset and buys the signalled side on every purchase. Its stake, martingale, take profit and stop
// loss are left as they are for the user to change.
export const configureEvenOddBot = (xml: string, { side, symbol, market, submarket }: TEvenOddBotSettings): string => {
    let out = xml;
    out = setField(out, 'MARKET_LIST', market);
    out = setField(out, 'SUBMARKET_LIST', submarket);
    out = setField(out, 'SYMBOL_LIST', symbol);
    out = setField(out, 'TRADETYPECAT_LIST', 'digits');
    out = setField(out, 'TRADETYPE_LIST', 'evenodd');
    out = setField(out, 'TYPE_LIST', 'both');
    out = setField(out, 'PURCHASE_LIST', side === 'EVEN' ? 'DIGITEVEN' : 'DIGITODD');
    return out;
};
