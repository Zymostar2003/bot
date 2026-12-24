import { fetchPastTicks, fetchPrices, proposalRequest } from '../deriv-data';
import { priceKey, TPrice, TTradeOptions } from '../replay';

jest.mock('@/components/shared', () => ({
    getRoundedNumber: (value: number) => Number(Number(value).toFixed(2)),
    formatTime: () => '00:00:00',
    isEmptyObject: (value: unknown) => !value || (typeof value === 'object' && Object.keys(value).length === 0),
}));

const options = (over: Partial<TTradeOptions> = {}): TTradeOptions => ({
    amount: 2,
    basis: 'stake',
    currency: 'USD',
    duration: 1,
    duration_unit: 't',
    prediction: 4,
    symbol: 'R_25',
    ...over,
});

describe('past ticks from Deriv', () => {
    // A market with a tick every 2 s from START to NOW; Deriv keeps only the last `kept` seconds of it and answers a
    // request past that with the newest ticks, as the real endpoint does.
    const START = 1_800_000_000;
    const fakeDeriv = ({ kept, page = 1000 }: { kept: number; page?: number }) => {
        const NOW = START + 200_000;
        const all: number[] = [];
        for (let time = START; time <= NOW; time += 2) all.push(time);
        const available = all.filter(time => time >= NOW - kept);
        const requests: Record<string, unknown>[] = [];
        const send = jest.fn(async (request: Record<string, unknown>) => {
            requests.push(request);
            const end = request.end === 'latest' ? Infinity : Number(request.end);
            let times = available.filter(time => time <= end);
            if (!times.length) times = available; // past the oldest tick kept: the newest ones
            times = times.slice(-Math.min(page, Number(request.count)));
            return { history: { times, prices: times.map(time => 100 + (time % 1000) / 1000) }, pip_size: 3 };
        });
        return { send, requests, NOW };
    };

    it('reads back page by page until it has the hours asked for, oldest first', async () => {
        const { send, requests, NOW } = fakeDeriv({ kept: 100_000 });
        const progress: number[] = [];
        const ticks = await fetchPastTicks(send, 'R_25', { hours: 24, onProgress: p => progress.push(p.ticks) });
        expect(ticks.pip).toBe(3);
        expect(ticks.epochs[ticks.epochs.length - 1]).toBe(NOW);
        expect(ticks.epochs[0]).toBe(NOW - 24 * 3600);
        expect(ticks.epochs.length).toBe((24 * 3600) / 2 + 1);
        expect([...ticks.epochs].every((time, k) => k === 0 || time === ticks.epochs[k - 1] + 2)).toBe(true);
        expect(ticks.quotes[0]).toBe(100 + ((NOW - 24 * 3600) % 1000) / 1000);
        expect(requests[0]).toEqual({ ticks_history: 'R_25', end: 'latest', count: 5000, style: 'ticks' });
        // A page of 1000 ticks reaches 999 ticks back; the next page ends just before its oldest tick.
        expect(requests[1].end).toBe(String(NOW - 999 * 2 - 1));
        expect(progress[progress.length - 1]).toBeGreaterThanOrEqual(ticks.epochs.length);
    });

    it('stops at the oldest tick Deriv keeps instead of reading the newest again', async () => {
        const { send, NOW } = fakeDeriv({ kept: 30_000 });
        const ticks = await fetchPastTicks(send, 'R_25', { hours: 24 });
        expect(ticks.epochs[0]).toBe(NOW - 30_000);
        expect(ticks.epochs.length).toBe(30_000 / 2 + 1);
        expect(new Set(ticks.epochs).size).toBe(ticks.epochs.length);
    });

    it("gives Deriv's error and never guesses the decimals", async () => {
        await expect(
            fetchPastTicks(async () => ({ error: { code: 'InvalidSymbol', message: 'Symbol R_0 invalid.' } }), 'R_0')
        ).rejects.toThrow('Symbol R_0 invalid.');
        await expect(
            fetchPastTicks(async () => ({ history: { times: [1, 2], prices: [1, 2] } }), 'R_25', { max_pages: 1 })
        ).rejects.toThrow(/decimals/);
    });
});

describe('prices from Deriv', () => {
    it('asks for the same contract the engine prices (tradeOptionToProposal)', () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { tradeOptionToProposal } = require('@/external/bot-skeleton/services/tradeEngine/utils/helpers');
        const cases: [string, Partial<TTradeOptions>][] = [
            ['DIGITOVER', {}],
            ['DIGITEVEN', { prediction: undefined }],
            ['CALL', { prediction: undefined, duration: 5 }],
            ['TICKHIGH', { prediction: 3, duration: 5 }],
            ['CALL', { prediction: undefined, barrierOffset: '+0.1' }],
            ['EXPIRYRANGE', { prediction: undefined, barrierOffset: '+0.1', secondBarrierOffset: '-0.1' }],
        ];
        cases.forEach(([contract_type, over]) => {
            const trade_options = options(over);
            const [engine] = tradeOptionToProposal({ ...trade_options, contractTypes: [contract_type] }, 'ref');
            const { passthrough, multiplier, ...engine_request } = engine;
            expect(passthrough).toBeDefined();
            expect(multiplier).toBeUndefined();
            expect(proposalRequest({ contract_type, trade_options })).toEqual(engine_request);
        });
    });

    it("keeps Deriv's price, keeps Deriv's refusal, and retries what the engine retries", async () => {
        const answers: Record<string, (() => unknown)[]> = {
            '2': [() => ({ proposal: { payout: '3.91', ask_price: '2' } })],
            '0.1': [() => ({ error: { code: 'ContractBuyValidationError', message: 'Minimum stake is 0.35.' } })],
            '4': [
                () => ({ error: { code: 'RateLimit', message: 'You have reached the rate limit for proposal.' } }),
                () => {
                    // The connection fails a request by rejecting it (failRequestsOnClose in appId.js).
                    throw { error: { code: 'DisconnectError', message: 'The connection to the server was lost.' } };
                },
                () => ({ proposal: { payout: 7.81, ask_price: 4 } }),
            ],
        };
        const send = jest.fn(async (request: Record<string, unknown>) => answers[String(request.amount)].shift()?.());
        const prices: Record<string, TPrice> = {};
        const requests = [2, 0.1, 4].map(amount => ({
            contract_type: 'DIGITOVER',
            trade_options: options({ amount }),
        }));
        await fetchPrices(send, requests, prices, { retry_ms: [0, 0, 0] });
        expect(prices[priceKey('DIGITOVER', options({ amount: 2 }))]).toEqual({ payout: 3.91, ask_price: 2 });
        expect(prices[priceKey('DIGITOVER', options({ amount: 0.1 }))]).toEqual({ error: 'Minimum stake is 0.35.' });
        expect(prices[priceKey('DIGITOVER', options({ amount: 4 }))]).toEqual({ payout: 7.81, ask_price: 4 });
        expect(send).toHaveBeenCalledTimes(5);
    });

    it('stops the test when Deriv keeps failing to answer', async () => {
        const send = jest.fn(async () => ({
            error: { code: 'RateLimit', message: 'You have reached the rate limit.' },
        }));
        await expect(
            fetchPrices(send, [{ contract_type: 'DIGITOVER', trade_options: options() }], {}, { retry_ms: [0, 0] })
        ).rejects.toThrow("Could not get Deriv's price for DIGITOVER: You have reached the rate limit.");
        expect(send).toHaveBeenCalledTimes(3);
    });
});
