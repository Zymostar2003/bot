import { TextDecoder, TextEncoder } from 'util';
import { allWindowPcts } from '@/utils/agent/digit-windows';
import { buildRecord, DB_WINDOWS, resolveRecord, TTickRecord } from '@/utils/agent-db/record';
import { analyseBrain } from '@/utils/signal-brain/brain';
import { answerLocally, buildContext, intentOf, QUICK_ACTIONS, TCopilotSnapshot } from '../analyst';
import { askRemote, parseEvents } from '../client';

const rng = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};

const snapshot = (): TCopilotSnapshot => {
    const r = rng(3);
    const digits = Array.from({ length: 1300 }, () => Math.floor(r() * 10));
    const report = analyseBrain({ digits: digits.slice(0, 1250) });
    const records: TTickRecord[] = [];
    let prev: number[][] | null = null;
    for (let i = 1200; i < 1260; i++) {
        const all = allWindowPcts(digits.slice(0, i + 1));
        const pcts = DB_WINDOWS.map(w => all[w]);
        const row = buildRecord({
            symbol: 'R_10',
            epoch: i,
            quote: i,
            digit: digits[i],
            window_pcts: pcts,
            previous_pcts: prev,
            report,
        });
        records.unshift(resolveRecord(row, digits[i + 1]));
        prev = pcts;
    }
    return { symbol: 'R_10', symbol_name: 'Volatility 10 Index', records, report, stored_rows: 900 };
};

describe('Copilot analyst', () => {
    const s = snapshot();

    it('routes questions to the right analysis', () => {
        expect(intentOf('How accurate were the probabilities?')).toBe('forecast');
        expect(intentOf('Which side is it balancing to?')).toBe('balance');
        expect(intentOf('which window is shifting')).toBe('shifts');
        expect(intentOf('how big a stake?')).toBe('risk');
        expect(intentOf('analyse now')).toBe('summary');
        expect(intentOf('hello there')).toBeNull();
    });

    it('answers every quick action from the data, with real numbers', () => {
        QUICK_ACTIONS.forEach(a => {
            const text = answerLocally(a.intent, s);
            expect(text.length).toBeGreaterThan(20);
            expect(text).not.toMatch(/NaN|undefined/);
        });
        expect(answerLocally('forecast', s)).toContain('900 stored');
        expect(answerLocally('forecast', s)).toMatch(/Even\/Odd: all ticks said \d+\.\d%, won \d+\.\d%/);
        expect(answerLocally('shifts', s)).toContain('1000: average move');
        expect(answerLocally('summary', s)).toContain('Volatility 10 Index');
    });

    it('builds a short plain-text context for the model', () => {
        const ctx = buildContext(s);
        expect(ctx.length).toBeLessThanOrEqual(6000);
        expect(ctx).not.toContain('**');
        expect(ctx).toContain('random number generator');
    });

    it('says when there is no data yet', () => {
        const empty = { ...s, records: [], report: null };
        expect(answerLocally('summary', empty)).toContain('Still gathering');
        expect(answerLocally('forecast', empty)).toContain('No resolved forecasts');
    });
});

// jsdom has no TextEncoder / TextDecoder; browsers do.
Object.assign(global, { TextEncoder, TextDecoder });

describe('Copilot client', () => {
    const sse = (events: object[]) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');

    it('reads text and the interaction id from the event stream, across chunk breaks', () => {
        const body = sse([
            { event_type: 'interaction.created', interaction: { id: 'int-1' } },
            { event_type: 'step.delta', delta: { type: 'text', text: 'Hello ' } },
            { event_type: 'step.delta', delta: { type: 'thought', text: 'hidden' } },
            { event_type: 'step.delta', delta: { type: 'text', text: 'world' } },
        ]);
        const state = { buffer: '', text: '', id: null as string | null };
        parseEvents(body.slice(0, 37), state);
        parseEvents(body.slice(37), state);
        expect(state).toMatchObject({ text: 'Hello world', id: 'int-1' });
    });

    const fetch_spy = jest.fn();
    beforeEach(() => {
        fetch_spy.mockReset();
        global.fetch = fetch_spy;
    });

    it('reports not_configured when the server has no key or the endpoint is missing', async () => {
        fetch_spy.mockResolvedValueOnce({
            ok: false,
            status: 503,
            headers: new Map([['Content-Type', 'application/json']]),
            json: async () => ({ error: 'not_configured' }),
        });
        expect(await askRemote({ question: 'q', context: '', previous_id: null })).toEqual({
            ok: false,
            reason: 'not_configured',
        });
        fetch_spy.mockResolvedValueOnce({
            ok: false,
            status: 405,
            headers: new Map(),
            json: async () => {
                throw new Error('html');
            },
        });
        expect((await askRemote({ question: 'q', context: '', previous_id: null })).ok).toBe(false);
        fetch_spy.mockRejectedValueOnce(new Error('offline'));
        expect(await askRemote({ question: 'q', context: '', previous_id: null })).toEqual({
            ok: false,
            reason: 'unavailable',
        });
    });

    it('streams the answer as it arrives', async () => {
        const chunks = [
            sse([{ event_type: 'interaction.created', interaction: { id: 'int-2' } }]),
            sse([{ event_type: 'step.delta', delta: { type: 'text', text: '* Odd leads' } }]),
        ].map(c => new TextEncoder().encode(c));
        let i = 0;
        fetch_spy.mockResolvedValueOnce({
            ok: true,
            status: 200,
            headers: new Map([['Content-Type', 'text/event-stream']]),
            body: {
                getReader: () => ({
                    read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }),
                }),
            },
        });
        const seen: string[] = [];
        const result = await askRemote({
            question: 'q',
            context: 'c',
            previous_id: 'int-1',
            onText: t => seen.push(t),
        });
        expect(result).toEqual({ ok: true, text: '* Odd leads', interaction_id: 'int-2' });
        expect(seen).toEqual(['* Odd leads']);
        const sent = JSON.parse(fetch_spy.mock.calls[0][1].body);
        expect(fetch_spy.mock.calls[0][0]).toBe('/api/copilot');
        expect(sent).toEqual({ question: 'q', context: 'c', previous_id: 'int-1' });
    });
});
