import { buildProposalParams } from '../contract-config';
import { getMarkets, getTradeTypeRules, parseDuration, TContractsForEntry, toMarketSymbols } from '../market-data';

jest.mock('@/external/bot-skeleton', () => ({ api_base: {} }));

const entry = (over: Partial<TContractsForEntry>): TContractsForEntry => ({
    contract_type: 'CALL',
    contract_category: 'callput',
    barrier_category: 'euro_atm',
    expiry_type: 'tick',
    min_contract_duration: '1t',
    max_contract_duration: '10t',
    ...over,
});

// Shape of contracts_for on a 1s volatility index, trimmed.
const entries: TContractsForEntry[] = [
    entry({}),
    entry({ contract_type: 'PUT' }),
    entry({ expiry_type: 'intraday', min_contract_duration: '15s', max_contract_duration: '1d' }),
    entry({ barrier_category: 'euro_non_atm', expiry_type: 'tick', min_contract_duration: '5t', barrier: '+0.37' }),
    entry({
        barrier_category: 'euro_non_atm',
        expiry_type: 'intraday',
        min_contract_duration: '2m',
        max_contract_duration: '1d',
        barrier: '+1.05',
    }),
    entry({
        contract_type: 'DIGITEVEN',
        contract_category: 'digits',
        barrier_category: 'non_financial',
        max_contract_duration: '10t',
    }),
];

describe('market data', () => {
    it('parses API durations', () => {
        expect(parseDuration('5t')).toEqual({ ticks: 5 });
        expect(parseDuration('2m')).toEqual({ seconds: 120 });
        expect(parseDuration('1d')).toEqual({ seconds: 86400 });
        expect(parseDuration('x')).toBeNull();
    });

    it('offers only the trade types the market has', () => {
        expect(getTradeTypeRules(entries, 'rise_fall')).not.toBeNull();
        expect(getTradeTypeRules(entries, 'even_odd')?.units).toEqual(['t']);
        expect(getTradeTypeRules(entries, 'touch_no_touch')).toBeNull();
        expect(getTradeTypeRules(entries, 'matches_differs')).toBeNull();
    });

    it('takes duration limits and barriers from contracts_for', () => {
        const rise = getTradeTypeRules(entries, 'rise_fall')!;
        expect(rise.units).toEqual(['t', 's', 'm', 'h']);
        expect(rise.limits.s).toEqual({ min: 15, max: 86400 });
        expect(rise.limits.h).toEqual({ min: 1, max: 24 });

        const higher = getTradeTypeRules(entries, 'higher_lower')!;
        expect(higher.limits.t).toEqual({ min: 5, max: 10 });
        expect(higher.limits.m?.min).toBe(2);
        expect(higher.barriers).toEqual({ tick: '+0.37', intraday: '+1.05' });
    });

    it('groups symbols by market, open state included', () => {
        const symbols = toMarketSymbols([
            {
                symbol: 'frxEURUSD',
                display_name: 'EUR/USD',
                market: 'forex',
                market_display_name: 'Forex',
                exchange_is_open: 0,
            },
            {
                symbol: '1HZ10V',
                display_name: 'Volatility 10 (1s) Index',
                market: 'synthetic_index',
                market_display_name: 'Derived',
                exchange_is_open: 1,
            },
        ]);
        expect(symbols[0].symbol).toBe('1HZ10V');
        expect(symbols[1].is_open).toBe(false);
        expect(getMarkets(symbols).map(m => m.label)).toEqual(['Derived', 'Forex']);
    });

    it('sends a price barrier for Higher/Lower and none for Rise/Fall', () => {
        const base = { stake: 1, currency: 'USD', duration: 5, duration_unit: 't' as const, symbol: 'R_10' };
        expect(buildProposalParams({ ...base, contract_type: 'CALL', barrier: '+0.37' }).barrier).toBe('+0.37');
        expect(buildProposalParams({ ...base, contract_type: 'CALL', barrier: '' })).not.toHaveProperty('barrier');
        expect(buildProposalParams({ ...base, contract_type: 'DIGITMATCH', barrier: 0 }).barrier).toBe('0');
    });
});
