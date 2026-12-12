import React from 'react';
import { api_base } from '@/external/bot-skeleton';
import { DerivStream } from '@/utils/deriv-websocket';
import { ActiveSymbols } from '@deriv/api-types';

const loadedSymbols = (): ActiveSymbols =>
    api_base.has_active_symbols ? ((api_base.active_symbols ?? []) as ActiveSymbols) : [];

// Every active symbol (all markets, the list Charts offers). Reuses the list dbot already fetched
// at connection open; if that isn't there yet, asks the public socket for it once.
const useActiveSymbols = (): ActiveSymbols => {
    const [symbols, setSymbols] = React.useState<ActiveSymbols>(loadedSymbols);

    React.useEffect(() => {
        if (symbols.length) return undefined;
        const stream = new DerivStream({ tag: 'ActiveSymbols' });
        stream.requestActiveSymbols(list => {
            setSymbols(loadedSymbols().length ? loadedSymbols() : ((list || []) as ActiveSymbols));
            stream.destroy();
        });
        return () => stream.destroy();
    }, [symbols.length]);

    return symbols;
};

export default useActiveSymbols;
