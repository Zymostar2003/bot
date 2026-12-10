import { useEffect, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { TProposalParams } from './contract-config';
import { getErrorMessage } from './trading-socket';

export type TQuote = {
    id: string;
    ask_price: number;
    payout: number;
    spot?: number;
    received_at: number;
};

type TSubscription = { unsubscribe: () => void };
type TProposalMessage = { proposal?: { id: string; ask_price: number; payout: number; spot?: number } };
type TSubscribableApi = {
    subscribe: (request: Record<string, unknown>) => {
        subscribe: (next: (message: TProposalMessage) => void, error: (e: unknown) => void) => TSubscription;
    };
};

const DEBOUNCE_MS = 300;

// Streams a price quote on api_base's shared public socket (no auth needed). Unsubscribing the observable
// makes DerivAPIBasic send `forget` for the stream.
//
// The public socket only pushes a new proposal when the price changes, and fixed-payout contracts (Rise/Fall
// and digits on a stake basis) may never change, so a quote's age says nothing about whether it is current.
// A quote is valid while its stream is: it is dropped on error or when the connection is lost, and the
// subscription is renewed when the connection comes back. The buy's `price` still caps what is paid.
const useProposal = (params: TProposalParams | null) => {
    const [quote, setQuote] = useState<TQuote | null>(null);
    const [error, setError] = useState('');
    const { connectionStatus } = useApiBase();
    const is_connected = connectionStatus === CONNECTION_STATUS.OPENED;
    const key = params ? JSON.stringify(params) : '';

    useEffect(() => {
        setQuote(null);
        setError('');
        if (!key || !is_connected) return undefined;

        let subscription: TSubscription | null = null;
        let is_active = true;
        const timer = setTimeout(() => {
            const api = api_base.api as unknown as TSubscribableApi | null;
            if (!api) {
                setError('Not connected. Waiting for the market data connection…');
                return;
            }
            subscription = api.subscribe({ proposal: 1, subscribe: 1, ...JSON.parse(key) }).subscribe(
                ({ proposal }) => {
                    if (!is_active || !proposal) return;
                    setError('');
                    setQuote({
                        id: proposal.id,
                        ask_price: Number(proposal.ask_price),
                        payout: Number(proposal.payout),
                        spot: proposal.spot,
                        received_at: Date.now(),
                    });
                },
                e => {
                    if (!is_active) return;
                    setQuote(null);
                    setError(getErrorMessage((e as { error?: unknown })?.error ?? e, 'Quote unavailable.'));
                }
            );
        }, DEBOUNCE_MS);

        return () => {
            is_active = false;
            clearTimeout(timer);
            subscription?.unsubscribe();
        };
    }, [key, is_connected]);

    return { quote, error };
};

export default useProposal;
