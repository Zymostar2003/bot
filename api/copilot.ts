// Vercel Function: POST /api/copilot. See server/copilot/ask.ts.
// Set GEMINI_API_KEY (and optionally COPILOT_MODELS) in the Vercel project's environment variables.
import { askCopilot } from '../server/copilot/ask';

export const POST = (request: Request) =>
    askCopilot(request, {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        COPILOT_MODELS: process.env.COPILOT_MODELS,
    });
