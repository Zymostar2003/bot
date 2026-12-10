import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { DURATION_LIMITS, TContractType, TDurationUnit, TRADE_TYPE_ORDER, TTradeType } from './contract-config';
import { getErrorMessage } from './trading-socket';

// Market and contract data the way DTrader reads it: every market from active_symbols, and what each
// market allows (trade types, durations, default barriers) from contracts_for.

export type TMarketSymbol = {
    symbol: string;
    display_name: string;
    market: string;
    market_display_name: string;
    submarket: string;
    submarket_display_name: string;
    is_open: boolean;
};

type TRawActiveSymbol = {
    symbol: string;
    display_name: string;
    market: string;
    market_display_name?: string;
    submarket?: string;
    submarket_display_name?: string;
    exchange_is_open?: number | boolean;
    is_trading_suspended?: number | boolean;
};

// DTrader's market order; anything else follows in the order the API sends it.
const MARKET_ORDER = ['synthetic_index', 'forex', 'indices', 'commodities', 'cryptocurrency'];

export const toMarketSymbols = (raw: TRawActiveSymbol[]): TMarketSymbol[] =>
    raw
        .map(item => ({
            symbol: item.symbol,
            display_name: item.display_name,
            market: item.market,
            market_display_name: item.market_display_name || item.market,
            submarket: item.submarket || item.market,
            submarket_display_name: item.submarket_display_name || item.submarket || '',
            is_open: !!item.exchange_is_open && !item.is_trading_suspended,
        }))
        .sort((a, b) => {
            const rank = (m: string) => (MARKET_ORDER.includes(m) ? MARKET_ORDER.indexOf(m) : MARKET_ORDER.length);
            return rank(a.market) - rank(b.market);
        });

export type TMarketGroup = { market: string; label: string };

export const getMarkets = (symbols: TMarketSymbol[]): TMarketGroup[] => {
    const seen = new Map<string, string>();
    symbols.forEach(s => {
        if (!seen.has(s.market)) seen.set(s.market, s.market_display_name);
    });
    return Array.from(seen, ([market, label]) => ({ market, label }));
};

// active_symbols is already loaded on api_base's shared public connection; no extra request.
export const useActiveSymbols = () => {
    const [symbols, setSymbols] = useState<TMarketSymbol[]>([]);

    useEffect(() => {
        let is_active = true;
        const read = () => {
            const list = toMarketSymbols((api_base.active_symbols ?? []) as TRawActiveSymbol[]);
            if (is_active && list.length) setSymbols(list);
            return list.length > 0;
        };
        if (read()) return undefined;
        const poll = setInterval(() => {
            if (read()) clearInterval(poll);
        }, 1000);
        return () => {
            is_active = false;
            clearInterval(poll);
        };
    }, []);

    return symbols;
};

export type TContractsForEntry = {
    contract_type: string;
    contract_category: string;
    barrier_category?: string;
    expiry_type: 'tick' | 'intraday' | 'daily' | string;
    min_contract_duration: string;
    max_contract_duration: string;
    barrier?: string | number;
};

export type TUnitLimits = Partial<Record<TDurationUnit, { min: number; max: number }>>;

export type TTradeTypeRules = {
    units: TDurationUnit[];
    limits: TUnitLimits;
    // Default price barrier per expiry type, as contracts_for suggests it.
    barriers: Partial<Record<'tick' | 'intraday' | 'daily', string>>;
};

const DIGIT_TYPES: Partial<Record<TTradeType, TContractType[]>> = {
    matches_differs: ['DIGITMATCH', 'DIGITDIFF'],
    even_odd: ['DIGITEVEN', 'DIGITODD'],
    over_under: ['DIGITOVER', 'DIGITUNDER'],
};

const belongsTo = (entry: TContractsForEntry, trade_type: TTradeType) => {
    switch (trade_type) {
        case 'rise_fall':
            return entry.contract_category === 'callput' && entry.barrier_category === 'euro_atm';
        case 'higher_lower':
            return entry.contract_category === 'callput' && entry.barrier_category === 'euro_non_atm';
        case 'touch_no_touch':
            return entry.contract_category === 'touchnotouch';
        default:
            return !!DIGIT_TYPES[trade_type]?.includes(entry.contract_type as TContractType);
    }
};

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

// "15s", "1m", "1h", "365d" -> seconds; "5t" -> ticks.
export const parseDuration = (value: string) => {
    const match = /^(\d+)([tsmhd])$/.exec(value || '');
    if (!match) return null;
    const amount = Number(match[1]);
    return match[2] === 't' ? { ticks: amount } : { seconds: amount * UNIT_SECONDS[match[2]] };
};

const mergeRange = (range: { min: number; max: number } | undefined, min: number, max: number) =>
    range ? { min: Math.min(range.min, min), max: Math.max(range.max, max) } : { min, max };

export const getTradeTypeRules = (entries: TContractsForEntry[], trade_type: TTradeType): TTradeTypeRules | null => {
    const matching = entries.filter(entry => belongsTo(entry, trade_type));
    if (!matching.length) return null;

    let ticks: { min: number; max: number } | undefined;
    let intraday: { min: number; max: number } | undefined;
    let daily: { min: number; max: number } | undefined;
    const barriers: TTradeTypeRules['barriers'] = {};

    matching.forEach(entry => {
        const min = parseDuration(entry.min_contract_duration);
        const max = parseDuration(entry.max_contract_duration);
        if (entry.barrier !== undefined && entry.barrier !== '') {
            const kind = entry.expiry_type as 'tick' | 'intraday' | 'daily';
            if (!barriers[kind]) barriers[kind] = String(entry.barrier);
        }
        if (!min || !max) return;
        if (entry.expiry_type === 'tick' && min.ticks && max.ticks) ticks = mergeRange(ticks, min.ticks, max.ticks);
        else if (entry.expiry_type === 'intraday' && min.seconds && max.seconds)
            intraday = mergeRange(intraday, min.seconds, max.seconds);
        else if (entry.expiry_type === 'daily' && min.seconds && max.seconds)
            daily = mergeRange(daily, min.seconds, max.seconds);
    });

    const limits: TUnitLimits = {};
    if (ticks) limits.t = ticks;
    if (intraday) {
        (['s', 'm', 'h'] as const).forEach(unit => {
            const size = UNIT_SECONDS[unit];
            const min = Math.ceil(intraday!.min / size);
            const max = Math.min(Math.floor(intraday!.max / size), DURATION_LIMITS[unit].max);
            if (min <= max && max >= 1) limits[unit] = { min, max };
        });
    }
    if (daily) {
        const min = Math.max(1, Math.ceil(daily.min / 86400));
        const max = Math.floor(daily.max / 86400);
        if (min <= max) limits.d = { min, max };
    }

    const units = (Object.keys(DURATION_LIMITS) as TDurationUnit[]).filter(unit => limits[unit]);
    return units.length ? { units, limits, barriers } : null;
};

export const getExpiryKind = (unit: TDurationUnit) => (unit === 't' ? 'tick' : unit === 'd' ? 'daily' : 'intraday');

type TContractsForState = { entries: TContractsForEntry[]; is_loading: boolean; error: string };

const cache = new Map<string, TContractsForEntry[]>();

type TSendApi = { send: (request: Record<string, unknown>) => Promise<{ contracts_for?: { available?: unknown[] } }> };

export const useContractsFor = (symbol: string) => {
    const [state, setState] = useState<TContractsForState>(() => ({
        entries: cache.get(symbol) ?? [],
        is_loading: !cache.has(symbol),
        error: '',
    }));

    useEffect(() => {
        const cached = cache.get(symbol);
        if (cached) {
            setState({ entries: cached, is_loading: false, error: '' });
            return undefined;
        }
        let is_active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        setState({ entries: [], is_loading: true, error: '' });

        const load = () => {
            const api = api_base.api as unknown as TSendApi | null;
            if (!api) {
                // The shared connection may not exist yet.
                timer = setTimeout(load, 1000);
                return;
            }
            api.send({ contracts_for: symbol })
                .then(response => {
                    const entries = (response.contracts_for?.available ?? []) as TContractsForEntry[];
                    cache.set(symbol, entries);
                    if (is_active) setState({ entries, is_loading: false, error: '' });
                })
                .catch(e => {
                    if (!is_active) return;
                    setState({
                        entries: [],
                        is_loading: false,
                        error: getErrorMessage((e as { error?: unknown })?.error ?? e, 'Could not load contracts.'),
                    });
                });
        };
        load();

        return () => {
            is_active = false;
            if (timer) clearTimeout(timer);
        };
    }, [symbol]);

    const available = TRADE_TYPE_ORDER.filter(type => getTradeTypeRules(state.entries, type));
    return { ...state, available };
};
