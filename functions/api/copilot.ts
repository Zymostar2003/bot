// Cloudflare Pages Function: POST /api/copilot. See server/copilot/ask.ts.
// Set GEMINI_API_KEY (and optionally COPILOT_MODELS) in the Pages project's environment variables.
import { askCopilot, TCopilotEnv } from '../../server/copilot/ask';

export const onRequestPost = ({ request, env }: { request: Request; env: TCopilotEnv }) => askCopilot(request, env);
