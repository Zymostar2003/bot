/**
 * @jest-environment node
 */
import { askCopilot } from '../ask';

const env = { GEMINI_API_KEY: 'test-key' };
const post = (body: unknown, origin: string | null = 'https://bot.example.com') =>
    new Request('https://bot.example.com/api/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
        body: JSON.stringify(body),
    });
const stream = (text: string) => new Response(text, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

describe('askCopilot', () => {
    const fetch_spy = jest.fn();
    beforeEach(() => {
        fetch_spy.mockReset();
        global.fetch = fetch_spy;
    });

    it('refuses other origins, bad input, and answers not_configured without a key', async () => {
        expect((await askCopilot(post({ question: 'hi' }, 'https://evil.example'), env)).status).toBe(403);
        expect((await askCopilot(post({ question: 'hi' }, null), env)).status).toBe(403);
        expect((await askCopilot(post({ question: '' }), env)).status).toBe(400);
        expect((await askCopilot(post({ question: 'x'.repeat(2001) }), env)).status).toBe(400);
        expect((await askCopilot(post({ question: 'hi', context: 'x'.repeat(8001) }), env)).status).toBe(400);
        const none = await askCopilot(post({ question: 'hi' }), {});
        expect(none.status).toBe(503);
        expect(await none.json()).toEqual({ error: 'not_configured' });
        expect(fetch_spy).not.toHaveBeenCalled();
    });

    it('sends the key only in the header and streams the answer back', async () => {
        fetch_spy.mockResolvedValue(stream('data: {"event_type":"step.delta"}\n\n'));
        const response = await askCopilot(
            post({ question: 'Which side?', context: 'Odd leads', previous_id: 'int-1' }),
            env
        );
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('text/event-stream');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(await response.text()).toContain('step.delta');

        const [url, init] = fetch_spy.mock.calls[0];
        expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
        expect(init.headers['x-goog-api-key']).toBe('test-key');
        const sent = JSON.parse(init.body);
        expect(JSON.stringify(sent)).not.toContain('test-key');
        expect(sent).toMatchObject({
            model: 'gemini-3.8-flash',
            input: 'Which side?',
            stream: true,
            generation_config: { thinking_level: 'low' },
            previous_interaction_id: 'int-1',
        });
        expect(sent.system_instruction).toContain('Odd leads');
    });

    it('drops a stale conversation id, then falls back to the next model', async () => {
        fetch_spy
            .mockResolvedValueOnce(new Response('{}', { status: 400 }))
            .mockResolvedValueOnce(new Response('{}', { status: 500 }))
            .mockResolvedValueOnce(stream('data: {}\n\n'));
        const response = await askCopilot(post({ question: 'hi', previous_id: 'old' }), env);
        expect(response.status).toBe(200);
        const bodies = fetch_spy.mock.calls.map(c => JSON.parse(c[1].body));
        expect(bodies[0].previous_interaction_id).toBe('old');
        expect(bodies[1].previous_interaction_id).toBeUndefined();
        expect(bodies[2].model).toBe('gemini-3.5-flash-lite');
        expect(bodies[2].generation_config).toBeUndefined();
    });

    it('does not pass upstream error bodies through', async () => {
        fetch_spy.mockResolvedValue(
            new Response('{"error":{"message":"API key not valid: test-key"}}', { status: 403 })
        );
        const response = await askCopilot(post({ question: 'hi' }), env);
        expect(response.status).toBe(502);
        expect(await response.text()).toBe('{"error":"key_rejected"}');
        fetch_spy.mockReset();
        fetch_spy.mockResolvedValue(new Response('{}', { status: 429 }));
        expect((await askCopilot(post({ question: 'hi' }), { ...env, COPILOT_MODELS: 'm1' })).status).toBe(429);
        expect(fetch_spy).toHaveBeenCalledTimes(1);
    });
});
