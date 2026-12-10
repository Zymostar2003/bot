export type TCalcCurrency = 'USDT' | 'KES';

export const CALC_CURRENCIES: TCalcCurrency[] = ['USDT', 'KES'];

// Deriv account currencies that are worth one US dollar, so calculator USDT values can be applied as-is.
const DOLLAR_ACCOUNT_CURRENCIES = ['USD', 'USDT', 'EUSDT', 'TUSDT', 'UST'];
export const isDollarAccountCurrency = (currency: string) =>
    DOLLAR_ACCOUNT_CURRENCIES.includes(String(currency).toUpperCase());

// USDT is treated as 1:1 with USD. Free, keyless endpoint; nothing about the user is sent.
const RATE_URL = 'https://open.er-api.com/v6/latest/USD';
const FETCH_TIMEOUT_MS = 8000;

export type TLiveRate = { kes_per_usdt: number; updated_at: string };

let cached: Promise<TLiveRate> | null = null;

export const fetchKesPerUsdt = (): Promise<TLiveRate> => {
    if (!cached) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        cached = fetch(RATE_URL, { signal: controller.signal })
            .then(response => response.json())
            .then(data => {
                const rate = Number(data?.rates?.KES);
                if (data?.result !== 'success' || !(rate > 0)) throw new Error('No KES rate in response.');
                return { kes_per_usdt: rate, updated_at: String(data.time_last_update_utc ?? '') };
            })
            .catch(error => {
                cached = null; // allow a retry on the next visit
                throw error;
            })
            .finally(() => clearTimeout(timer));
    }
    return cached;
};

// Converts an amount between the two calculator currencies at `kes_per_usdt`.
export const convert = (amount: number, from: TCalcCurrency, to: TCalcCurrency, kes_per_usdt: number) => {
    if (from === to) return amount;
    return from === 'USDT' ? amount * kes_per_usdt : amount / kes_per_usdt;
};

export const formatMoney = (amount: number, currency: TCalcCurrency) =>
    `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
