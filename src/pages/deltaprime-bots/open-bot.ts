import { load, save_types } from '@/external/bot-skeleton';

// Bot Builder's workspace is created once the app starts; wait briefly for it if the user
// opens a bot straight after opening the page.
export const waitForWorkspace = async (timeout_ms = 10000) => {
    const started = Date.now();
    while (Date.now() - started < timeout_ms) {
        // derivWorkspace is set on the global Blockly by DBot at runtime; Blockly's own types don't know it.
        const workspace = (window.Blockly as unknown as { derivWorkspace?: unknown } | undefined)?.derivWorkspace;
        if (workspace) return workspace;
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    return null;
};

// The Bot Builder workspace as XML text, or null when it isn't there yet.
export const workspaceXml = (): string | null => {
    const blockly = window.Blockly as unknown as
        | {
              derivWorkspace?: unknown;
              Xml?: { workspaceToDom: (ws: unknown) => Element; domToText: (dom: Element) => string };
          }
        | undefined;
    if (!blockly?.derivWorkspace || !blockly.Xml) return null;
    try {
        const dom = blockly.Xml.workspaceToDom(blockly.derivWorkspace);
        // Without is_dbot, loading treats the file as an old Binary Bot strategy and converts it,
        // which empties its fields; saving does the same.
        dom.setAttribute('is_dbot', 'true');
        dom.setAttribute('collection', 'false');
        return blockly.Xml.domToText(dom);
    } catch {
        return null;
    }
};

// Loads a bot's XML into the Bot Builder workspace. Throws if the workspace isn't ready or the load fails.
// `quiet`: no "You've successfully imported a bot" toast (bots opened for a signal, which say so themselves).
export const loadBotIntoBuilder = async (block_string: string, file_name: string, { quiet = false } = {}) => {
    const workspace = await waitForWorkspace();
    if (!workspace) throw new Error('Bot Builder is not ready yet.');
    const result = await load({
        block_string,
        file_name,
        workspace,
        from: save_types.UNSAVED,
        drop_event: null,
        strategy_id: null,
        showIncompatibleStrategyDialog: null,
        show_snackbar: !quiet,
    });
    if (result?.error) throw new Error(result.error);
};
