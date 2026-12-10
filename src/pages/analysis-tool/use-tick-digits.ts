import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { getLastDigit, TTick } from './digit-utils';
import { getSharedTicksService, isSharedTicksValid } from './shared-ticks';

type TStatus = 'idle' | 'loading' | 'live' | 'error';

type TTickDigits = {
    digits: number[];
    price: string;
    pip_size: number;
    status: TStatus;
    error: string;
};

const HEALTH_CHECK_MS = 3000;

export const getPipSize = (symbol: string) => (api_base.pip_sizes as Record<string, number>)?.[symbol] ?? 2;

// Streams the last `window_size` ticks of `symbol` from the shared TicksService and maps them to last digits
// (oldest first).
const useTickDigits = (symbol: string, window_size: number): TTickDigits => {
    const [ticks, setTicks] = useState<TTick[]>([]);
    const [status, setStatus] = useState<TStatus>('idle');
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        if (!symbol) return undefined;
        let is_active = true;
        let key: string | null = null;
        const service = getSharedTicksService();
        if (!service) {
            setStatus('loading');
            const wait = setTimeout(() => is_active && setRetry(n => n + 1), HEALTH_CHECK_MS);
            return () => {
                is_active = false;
                clearTimeout(wait);
            };
        }

        setStatus('loading');
        setError('');
        service
            .monitor({
                symbol,
                count: window_size,
                quiet: true,
                callback: (next: TTick[]) => {
                    if (!is_active) return;
                    setTicks(next);
                    setStatus('live');
                },
            })
            .then((monitor_key: string) => {
                key = monitor_key;
                if (!is_active) service.stopMonitor({ symbol, key });
            })
            .catch((e: { message?: string }) => {
                if (!is_active) return;
                setStatus('error');
                setError(e?.message ?? 'Could not load ticks for this market.');
            });

        // Re-attach if the shared service lost its stream (reconnect, or the bot stopping and forgetting ticks).
        const health = setInterval(() => {
            if (is_active && !isSharedTicksValid(service)) setRetry(n => n + 1);
        }, HEALTH_CHECK_MS);

        return () => {
            is_active = false;
            clearInterval(health);
            if (key) service.stopMonitor({ symbol, key });
        };
    }, [symbol, window_size, retry]);

    const pip_size = getPipSize(symbol);
    const windowed = ticks.slice(-window_size);
    const last = windowed[windowed.length - 1];

    return {
        digits: windowed.map(tick => getLastDigit(tick.quote, pip_size)),
        price: last ? Number(last.quote).toFixed(pip_size) : '',
        pip_size,
        status,
        error,
    };
};

export default useTickDigits;
