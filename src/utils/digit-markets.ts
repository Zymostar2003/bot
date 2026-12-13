import React from 'react';
import { api_base } from '@/external/bot-skeleton';

// Which markets Deriv offers digit contracts (Even/Odd, Over/Under, Matches/Differs) on, read from Deriv's own
// contracts_for answer for each Derived market, so the list follows what Deriv really offers. Kept for
// CACHE_MS in localStorage; until it is known, callers fall back to Continuous Indices, which always offer them.

const CACHE_KEY = 'deriv_digit_symbols';
const CACHE_MS = 12 * 60 * 60 * 1000;
const PARALLEL = 4;

type TSymbol = { symbol?: string; market?: string };
type TContract = { contract_category?: string };

export const offersDigits = (contracts: TContract[] = []) => contracts.some(c => c.contract_category === 'digits');

export const getCachedDigitSymbols = (): Set<string> | null => {
    try {
        const saved = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as { at: number; symbols: string[] } | null;
        if (!saved || !Array.isArray(saved.symbols) || Date.now() - saved.at > CACHE_MS) return null;
        return new Set(saved.symbols);
    } catch {
        return null;
    }
};

const askDeriv = async (symbol: string): Promise<boolean | null> => {
    try {
        const response = await api_base.api?.send({ contracts_for: symbol });
        if (!response || response.error) return null;
        return offersDigits(response.contracts_for?.available);
    } catch {
        return null;
    }
};

let pending: Promise<Set<string> | null> | null = null;

// Asks Deriv about every Derived market (a few at a time). Returns null when Deriv could not be asked about
// all of them, so a half-answered list is never cached.
export const loadDigitSymbols = (symbols: TSymbol[]): Promise<Set<string> | null> => {
    const cached = getCachedDigitSymbols();
    if (cached) return Promise.resolve(cached);
    if (pending) return pending;
    const candidates = symbols.filter(s => s.symbol && s.market === 'synthetic_index').map(s => s.symbol as string);
    if (!candidates.length || !api_base.api) return Promise.resolve(null);

    pending = (async () => {
        const found = new Set<string>();
        let answered = 0;
        for (let i = 0; i < candidates.length; i += PARALLEL) {
            const batch = candidates.slice(i, i + PARALLEL);
            // eslint-disable-next-line no-await-in-loop
            const results = await Promise.all(batch.map(askDeriv));
            results.forEach((digits, index) => {
                if (digits === null) return;
                answered++;
                if (digits) found.add(batch[index]);
            });
        }
        if (answered < candidates.length || !found.size) return null;
        localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), symbols: [...found] }));
        return found;
    })().finally(() => {
        pending = null;
    });
    return pending;
};

// The set of symbols with digit contracts, once known (null while it loads or if Deriv could not be asked).
export const useDigitSymbols = (symbols: TSymbol[]) => {
    const [digit_symbols, setDigitSymbols] = React.useState<Set<string> | null>(getCachedDigitSymbols);
    React.useEffect(() => {
        if (digit_symbols || !symbols.length) return undefined;
        let is_active = true;
        loadDigitSymbols(symbols).then(found => is_active && found && setDigitSymbols(found));
        return () => {
            is_active = false;
        };
    }, [symbols, digit_symbols]);
    return digit_symbols;
};
