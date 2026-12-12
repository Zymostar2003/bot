// Server side of the Agent's AI Copilot: forwards a question (and the Agent's data summary) to
// Google's Gemini Interactions API and streams the answer back.
//
// The Gemini key stays on the server: set GEMINI_API_KEY in the hosting project's environment
// variables (Vercel: Project → Settings → Environment Variables). Without it the endpoint answers
// 503 { error: 'not_configured' } and the Copilot answers from its own analyst instead.
// COPILOT_MODELS (optional) lists models to try in order, e.g. "gemini-3.8-flash:low,gemini-3.5-flash-lite".
//
// Only this site's own pages may call it, inputs are size-limited, and nothing is logged or stored.

const AI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODELS = 'gemini-3.8-flash:low,gemini-3.5-flash-lite';
const SYSTEM =
    'You are the Delta Prime AI Copilot inside a Deriv digit-analysis tool. Think critically and give sharp, ' +
    'concise, actionable insight, under 120 words, using bullet points. Base every number on the data given; ' +
    'never invent figures. Digits come from a random number generator: say plainly when the data shows no real ' +
    'edge, and never promise wins.';

const MAX_QUESTION = 2000;
const MAX_CONTEXT = 8000;
const MAX_ID = 200;

export type TCopilotEnv = { GEMINI_API_KEY?: string; COPILOT_MODELS?: string };

const json = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

const modelsOf = (env: TCopilotEnv) =>
    (env.COPILOT_MODELS || DEFAULT_MODELS)
        .split(',')
        .map(m => m.trim())
        .filter(Boolean)
        .map(m => {
            const [id, level] = m.split(':');
            return { id, level: level || null };
        });

export const askCopilot = async (request: Request, env: TCopilotEnv): Promise<Response> => {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const origin = request.headers.get('Origin');
    if (!origin || origin !== new URL(request.url).origin) return json(403, { error: 'forbidden_origin' });
    if (!env.GEMINI_API_KEY) return json(503, { error: 'not_configured' });

    let body: { question?: unknown; context?: unknown; previous_id?: unknown };
    try {
        body = await request.json();
    } catch {
        return json(400, { error: 'invalid_request' });
    }
    const { question, context, previous_id } = body;
    if (typeof question !== 'string' || !question.trim() || question.length > MAX_QUESTION) {
        return json(400, { error: 'invalid_request' });
    }
    if (context !== undefined && (typeof context !== 'string' || context.length > MAX_CONTEXT)) {
        return json(400, { error: 'invalid_request' });
    }
    const prev = typeof previous_id === 'string' && previous_id.length <= MAX_ID ? previous_id : null;
    const system = `${SYSTEM}\n\nCurrent data from the Agent:\n${context ?? ''}`;

    let last_status = 502;
    const models = modelsOf(env);
    for (let i = 0; i < models.length; i++) {
        const model = models[i];
        // The first model continues the conversation; if that id is rejected, retry it without one.
        const prev_options = i === 0 && prev ? [prev, null] : [null];
        for (const prev_id of prev_options) {
            const payload: Record<string, unknown> = {
                model: model.id,
                input: question,
                system_instruction: system,
                stream: true,
            };
            if (model.level) payload.generation_config = { thinking_level: model.level };
            if (prev_id) payload.previous_interaction_id = prev_id;
            let upstream: Response;
            try {
                // eslint-disable-next-line no-await-in-loop
                upstream = await fetch(AI_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
                    body: JSON.stringify(payload),
                });
            } catch {
                last_status = 502;
                break;
            }
            if (upstream.ok && upstream.body) {
                return new Response(upstream.body, {
                    status: 200,
                    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
                });
            }
            last_status = upstream.status;
            if (upstream.status === 401 || upstream.status === 403) return json(502, { error: 'key_rejected' });
            if (prev_id && (upstream.status === 400 || upstream.status === 404)) continue;
            break;
        }
    }
    return json(last_status === 429 ? 429 : 502, { error: last_status === 429 ? 'rate_limited' : 'upstream_error' });
};
