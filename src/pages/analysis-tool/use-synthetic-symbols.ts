import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';

export type TSymbolOption = { symbol: string; display_name: string };

type TActiveSymbol = { symbol: string; display_name: string; market: string; exchange_is_open?: number | boolean };

// Synthetic indices from api_base's cached active_symbols (already loaded on the shared public connection,
// so no extra request is made).
const useSyntheticSymbols = () => {
    const [symbols, setSymbols] = useState<TSymbolOption[]>([]);

    useEffect(() => {
        let is_active = true;
        const read = () => {
            const list = ((api_base.active_symbols ?? []) as TActiveSymbol[])
                .filter(item => item.market === 'synthetic_index' && item.exchange_is_open !== 0)
                .map(({ symbol, display_name }) => ({ symbol, display_name }));
            if (is_active && list.length) setSymbols(list);
            return list.length > 0;
        };
        if (read()) return undefined;

        // active_symbols may still be loading, or the connection may not exist yet.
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

export default useSyntheticSymbols;
