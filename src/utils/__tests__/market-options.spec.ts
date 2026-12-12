import { ActiveSymbols } from '@deriv/api-types';
import { getFirstSymbolOfMarket, getMarketOfSymbol, getMarketOptions, getSymbolOptions } from '../market-options';

const sym = (
    symbol: string,
    display_name: string,
    market: string,
    market_display_name: string,
    submarket: string,
    submarket_display_name: string
) => ({ symbol, display_name, market, market_display_name, submarket, submarket_display_name });

const SYMBOLS = [
    sym('frxEURUSD', 'EUR/USD', 'forex', 'Forex', 'major_pairs', 'Major Pairs'),
    sym('cryBTCUSD', 'BTC/USD', 'cryptocurrency', 'Cryptocurrencies', 'non_stable_coin', 'Cryptocurrencies'),
    sym('R_50', 'Volatility 50 Index', 'synthetic_index', 'Derived', 'random_index', 'Continuous Indices'),
    sym('JD10', 'Jump 10 Index', 'synthetic_index', 'Derived', 'jump_index', 'Jump Indices'),
    sym('R_10', 'Volatility 10 Index', 'synthetic_index', 'Derived', 'random_index', 'Continuous Indices'),
    sym('frxAUDJPY', 'AUD/JPY', 'forex', 'Forex', 'minor_pairs', 'Minor Pairs'),
] as unknown as ActiveSymbols;

describe('market-options', () => {
    it('lists every market once, Derived first and the rest alphabetically', () => {
        expect(getMarketOptions(SYMBOLS)).toEqual([
            { text: 'Derived', value: 'synthetic_index' },
            { text: 'Cryptocurrencies', value: 'cryptocurrency' },
            { text: 'Forex', value: 'forex' },
        ]);
    });

    it("lists a market's assets grouped by submarket", () => {
        expect(getSymbolOptions(SYMBOLS, 'synthetic_index')).toEqual([
            { text: 'Volatility 10 Index', value: 'R_10', group: 'Continuous Indices' },
            { text: 'Volatility 50 Index', value: 'R_50', group: 'Continuous Indices' },
            { text: 'Jump 10 Index', value: 'JD10', group: 'Jump Indices' },
        ]);
        expect(getSymbolOptions(SYMBOLS, 'forex').map(o => o.group)).toEqual(['Major Pairs', 'Minor Pairs']);
    });

    it('finds the market of an asset and the first asset of a market', () => {
        expect(getMarketOfSymbol(SYMBOLS, 'frxEURUSD')).toBe('forex');
        expect(getMarketOfSymbol(SYMBOLS, 'UNKNOWN')).toBeUndefined();
        expect(getFirstSymbolOfMarket(SYMBOLS, 'synthetic_index')).toBe('R_10');
        expect(getFirstSymbolOfMarket(SYMBOLS, 'indices')).toBeUndefined();
    });
});
