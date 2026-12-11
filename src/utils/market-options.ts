import { ActiveSymbols } from '@deriv/api-types';

// Market and asset dropdown options built from the full `active_symbols` list, the same list the
// Charts tab offers: every market (Derived, Forex, Stock Indices, Commodities, Cryptocurrencies),
// Derived first and the rest in alphabetical order, each market's assets grouped by submarket.

export type TActiveSymbol = ActiveSymbols[number];

export type TMarketOption = { text: string; value: string };
export type TSymbolOption = { text: string; value: string; group: string };

export const DERIVED_MARKET = 'synthetic_index';

const byName = (a: string, b: string) => a.localeCompare(b);

export const getMarketOptions = (symbols: ActiveSymbols): TMarketOption[] => {
    const names = new Map<string, string>();
    symbols.forEach(s => {
        if (s.market && !names.has(s.market)) names.set(s.market, s.market_display_name || s.market);
    });
    return [...names.entries()]
        .sort(([a, a_name], [b, b_name]) => {
            if (a === DERIVED_MARKET) return -1;
            if (b === DERIVED_MARKET) return 1;
            return byName(a_name, b_name);
        })
        .map(([value, text]) => ({ text, value }));
};

export const getSymbolOptions = (symbols: ActiveSymbols, market: string): TSymbolOption[] =>
    symbols
        .filter(s => s.market === market)
        .slice()
        .sort(
            (a, b) =>
                byName(a.submarket_display_name ?? '', b.submarket_display_name ?? '') ||
                byName(a.display_name ?? '', b.display_name ?? '')
        )
        .map(s => ({ text: s.display_name, value: s.symbol, group: s.submarket_display_name || s.submarket }));

export const getMarketOfSymbol = (symbols: ActiveSymbols, symbol: string): string | undefined =>
    symbols.find(s => s.symbol === symbol)?.market;

export const getFirstSymbolOfMarket = (symbols: ActiveSymbols, market: string): string | undefined =>
    getSymbolOptions(symbols, market)[0]?.value;
