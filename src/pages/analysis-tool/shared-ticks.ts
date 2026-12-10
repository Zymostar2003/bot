import { api_base } from '@/external/bot-skeleton';
import TicksService from '@/external/bot-skeleton/services/api/ticks_service';

// One TicksService for UI tabs, on api_base's shared public connection. TicksService reuses an existing
// subscription for a symbol (falling back to a history-only request on AlreadySubscribed), so the
// Analysis Tool never opens a second tick stream for a symbol the bot is already watching.
//
// The service is rebuilt when it can no longer receive ticks: api_base reconnected (new `api`), the bot
// stopping cleared api_base's message subscriptions, or a `forget_all: ticks` dropped the server streams.
type TSharedTicks = {
    api: unknown;
    service: TicksService;
    is_stale: boolean;
    forget_watch?: { unsubscribe: () => void };
};

let shared: TSharedTicks | null = null;

const hasLiveObserver = (service: TicksService) => {
    // TicksService pushes its onMessage subscription to api_base.subscriptions in observe().
    const own = (service as unknown as { own_subscription?: unknown }).own_subscription;
    return !own || api_base.subscriptions.includes(own as (typeof api_base.subscriptions)[number]);
};

const create = (): TSharedTicks => {
    const before = api_base.subscriptions.length;
    const service = new TicksService();
    const own_subscription = api_base.subscriptions.length > before ? api_base.subscriptions.at(-1) : undefined;
    (service as unknown as { own_subscription?: unknown }).own_subscription = own_subscription;

    const entry: TSharedTicks = { api: api_base.api, service, is_stale: false };
    entry.forget_watch = api_base.api?.onMessage().subscribe((message: unknown) => {
        const data = (message as { data?: { msg_type?: string; echo_req?: { forget_all?: unknown } } })?.data;
        if (data?.msg_type !== 'forget_all') return;
        const types = ([] as unknown[]).concat(data.echo_req?.forget_all ?? []);
        if (types.includes('ticks')) entry.is_stale = true;
    });
    return entry;
};

export const isSharedTicksValid = (service: TicksService) =>
    !!shared &&
    shared.service === service &&
    !shared.is_stale &&
    shared.api === api_base.api &&
    hasLiveObserver(service);

export const getSharedTicksService = (): TicksService | null => {
    if (!api_base.api) return null;
    if (!shared || !isSharedTicksValid(shared.service)) {
        shared?.forget_watch?.unsubscribe();
        shared = create();
    }
    return shared.service;
};
