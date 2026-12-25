import { tickDurationFromXml } from './settlement';

// The tick duration the bot in Bot Builder trades (its trade options' Duration, in Ticks; the Universal Risk Manager
// keeps the user's), so the Agent, the Scanner and Smart Analysis score Rise/Fall over the same N ticks the bot's
// contracts will run. Read at most every 10 s: serialising the workspace is not free. 1 when the duration isn't a
// plain number of ticks or no bot is loaded.
const READ_EVERY = 10_000;
let cache = { value: 1, read_at: -Infinity };

// The workspace as XML, read through the global Blockly (as deltaprime-bots/open-bot.ts does), so this module
// doesn't pull the bot engine into the pages that use it.
const workspaceText = (): string | null => {
    const blockly = (typeof window === 'undefined' ? undefined : window.Blockly) as unknown as
        | {
              derivWorkspace?: unknown;
              Xml?: { workspaceToDom: (ws: unknown) => Element; domToText: (dom: Element) => string };
          }
        | undefined;
    if (!blockly?.derivWorkspace || !blockly.Xml) return null;
    try {
        return blockly.Xml.domToText(blockly.Xml.workspaceToDom(blockly.derivWorkspace));
    } catch {
        return null;
    }
};

export const botTickDuration = (): number => {
    const now = Date.now();
    if (now - cache.read_at > READ_EVERY) cache = { value: tickDurationFromXml(workspaceText()) ?? 1, read_at: now };
    return cache.value;
};

/** For tests: forget the cached duration. */
export const resetBotTickDuration = () => {
    cache = { value: 1, read_at: -Infinity };
};
