import { tradeDefinitionCode } from '@/external/bot-skeleton/scratch/blocks/Binary/Trade Definition/trade-definition-code';

// What the past-ticks test reads from, and changes in, the bot open in Bot Builder: the bot's code (as Run gets it,
// without the account token), its market, and the numbers its Trade parameters block starts with (its settings).

type TField = {
    name?: string;
    getValue: () => unknown;
    getOptions?: (use_cache?: boolean) => [unknown, string][];
};
type TBlock = {
    id: string;
    type: string;
    getInputTargetBlock: (name: string) => TBlock | null;
    getNextBlock: () => TBlock | null;
    getFieldValue: (name: string) => string | null;
    setFieldValue: (value: string, name: string) => void;
    getChildByType?: (type: string) => TBlock | null;
    getField?: (name: string) => TField | null;
    inputList?: { fieldRow: TField[] }[];
    isEnabled?: () => boolean;
};
type TWorkspaceEvent = { isUiEvent?: boolean };
export type TTestWorkspace = {
    getAllBlocks: (ordered: boolean) => TBlock[];
    getBlockById: (id: string) => TBlock | null;
    getVariableById: (id: string) => { name: string } | null;
    addChangeListener?: (listener: (event: TWorkspaceEvent) => void) => unknown;
    removeChangeListener?: (listener: (event: TWorkspaceEvent) => void) => void;
};
type TGenerator = { forBlock: Record<string, (block: TBlock) => string> };
export type TTestDbot = { generateCode: () => string; shouldRunBot: () => boolean };

const tradeDefinition = (workspace: TTestWorkspace) =>
    workspace.getAllBlocks(false).find(block => block.type === 'trade_definition' && block.isEnabled?.() !== false);

const marketBlock = (workspace: TTestWorkspace) =>
    tradeDefinition(workspace)?.getChildByType?.('trade_definition_market') ?? null;

/** The market the bot trades (its Trade parameters block), or null if it has none. */
export const botMarket = (workspace: TTestWorkspace): string | null =>
    marketBlock(workspace)?.getFieldValue('SYMBOL_LIST') ?? null;

export type TMarketOption = { symbol: string; name: string };

/**
 * The markets Bot Builder offers in the bot's market block, next to the one it trades: the same group, such as the
 * Continuous Indices for a bot on a Volatility index, with Bot Builder's names.
 */
export const marketOptions = (workspace: TTestWorkspace): TMarketOption[] => {
    const options = marketBlock(workspace)?.getField?.('SYMBOL_LIST')?.getOptions?.(false) ?? [];
    return options.flatMap(([name, symbol]) =>
        typeof name === 'string' && name && symbol && symbol !== 'na' ? [{ symbol, name }] : []
    );
};

/**
 * The markets the bot's market block offers, once Bot Builder has filled its list: a freshly loaded bot's block gets
 * it a moment after it is made. Gives what it has (maybe nothing) if the list doesn't come within timeout_ms.
 */
export const loadedMarketOptions = async (
    workspace: TTestWorkspace,
    { timeout_ms = 5000, every_ms = 100 }: { timeout_ms?: number; every_ms?: number } = {}
): Promise<TMarketOption[]> => {
    const started = Date.now();
    for (;;) {
        const market = botMarket(workspace);
        const options = marketOptions(workspace);
        if (!market || options.some(option => option.symbol === market) || Date.now() - started >= timeout_ms) {
            return options;
        }
        await new Promise(resolve => setTimeout(resolve, every_ms));
    }
};

/** The kind of contract the bot buys, from its trade type block (digits, Over/Under), and the market group it is in. */
export type TBotTradeType = { market: string; submarket: string; category: string; trade_type: string; name: string };

export const botTradeType = (workspace: TTestWorkspace): TBotTradeType | null => {
    const market_block = marketBlock(workspace);
    const type_block = tradeDefinition(workspace)?.getChildByType?.('trade_definition_tradetype');
    if (!market_block || !type_block) return null;
    const trade_type = type_block.getFieldValue('TRADETYPE_LIST') ?? '';
    const [name] =
        type_block
            .getField?.('TRADETYPE_LIST')
            ?.getOptions?.(false)
            ?.find(([, value]) => value === trade_type) ?? [];
    return {
        market: market_block.getFieldValue('MARKET_LIST') ?? '',
        submarket: market_block.getFieldValue('SUBMARKET_LIST') ?? '',
        category: type_block.getFieldValue('TRADETYPECAT_LIST') ?? '',
        trade_type,
        name: typeof name === 'string' && name ? name : trade_type,
    };
};

/** What the test asks of Bot Builder's store of each market's contracts (services/api/contracts-for.js). */
export type TContractsFor = {
    getContractsFor: (symbol: string) => Promise<unknown[]>;
    getTradeTypeCategories: (market: string, submarket: string, symbol: string) => Promise<[unknown, string][]>;
    getTradeTypes: (
        market: string,
        submarket: string,
        symbol: string,
        category: string
    ) => Promise<[unknown, string][]>;
};

/**
 * Whether `symbol` offers the kind of contract the bot buys, asked as Bot Builder's trade type block asks when the
 * market changes: where it isn't offered, that block switches the bot to one that is (Range Break indices offer
 * Multipliers, not digits). null: no contracts came for it, which is what Bot Builder gives when Deriv's answer fails.
 */
export const offersTradeType = async (
    contracts_for: TContractsFor,
    trade: TBotTradeType,
    symbol: string
): Promise<boolean | null> => {
    const contracts = await contracts_for.getContractsFor(symbol);
    if (!contracts?.length) return null;
    const categories = await contracts_for.getTradeTypeCategories(trade.market, trade.submarket, symbol);
    if (!categories.some(([, value]) => value === trade.category)) return false;
    const trade_types = await contracts_for.getTradeTypes(trade.market, trade.submarket, symbol, trade.category);
    return trade_types.some(([, value]) => value === trade.trade_type);
};

/** Every field of every block but the market itself: what a change of market must leave as it was. */
const everythingButTheMarket = (workspace: TTestWorkspace) =>
    JSON.stringify(
        workspace
            .getAllBlocks(false)
            .map(block => [
                block.id,
                block.type,
                (block.inputList ?? []).flatMap(input =>
                    input.fieldRow
                        .filter(
                            field =>
                                field.name &&
                                !(block.type === 'trade_definition_market' && field.name === 'SYMBOL_LIST')
                        )
                        .map(field => [field.name, field.getValue()])
                ),
            ])
            .sort(([a], [b]) => String(a).localeCompare(String(b)))
    );

/** Resolves once the workspace has gone quiet_ms with no change (Bot Builder's blocks updating themselves), or at max_ms. */
const settle = (workspace: TTestWorkspace, quiet_ms: number, max_ms: number) =>
    new Promise<void>(resolve => {
        let quiet: ReturnType<typeof setTimeout>;
        const listener = (event: TWorkspaceEvent) => {
            if (event?.isUiEvent) return;
            clearTimeout(quiet);
            quiet = setTimeout(done, quiet_ms);
        };
        const done = () => {
            clearTimeout(quiet);
            clearTimeout(limit);
            workspace.removeChangeListener?.(listener);
            resolve();
        };
        const limit = setTimeout(done, max_ms);
        quiet = setTimeout(done, quiet_ms);
        workspace.addChangeListener?.(listener);
    });

export type TMarketChange = 'unchanged' | 'changed' | 'refused' | 'put_back' | 'changed_more';

/**
 * Sets the bot's market as loading the bot with that market would, and waits for Bot Builder's blocks to finish
 * updating for it (trade types, durations). The change is in a "dbot-load" event group, as Bot Builder's own loads
 * are: its blocks then keep the bot's other choices (contract type, duration, prediction), where a market picked by
 * hand resets them, the contract type to "Both".
 * Should Bot Builder change anything else all the same, `restore` (loading the bot as it was) puts it back:
 * 'put_back' once it is exactly as before, 'changed_more' when it isn't.
 */
export const changeMarket = async (
    workspace: TTestWorkspace,
    symbol: string,
    {
        restore,
        quiet_ms = 500,
        max_ms = 10000,
    }: { restore?: () => Promise<unknown>; quiet_ms?: number; max_ms?: number } = {}
): Promise<TMarketChange> => {
    const block = marketBlock(workspace);
    if (!block) return 'refused';
    const old_symbol = block.getFieldValue('SYMBOL_LIST');
    if (old_symbol === symbol) return 'unchanged';
    if (!marketOptions(workspace).some(option => option.symbol === symbol)) return 'refused';
    const before = everythingButTheMarket(workspace);
    const events = (window as unknown as { Blockly?: { Events?: { setGroup: (group: string | boolean) => void } } })
        .Blockly?.Events;
    events?.setGroup(`dbot-load-past-ticks-${Date.now()}`);
    try {
        block.setFieldValue(symbol, 'SYMBOL_LIST');
    } finally {
        events?.setGroup(false);
    }
    if (block.getFieldValue('SYMBOL_LIST') !== symbol) return 'refused';
    await settle(workspace, quiet_ms, max_ms);
    if (everythingButTheMarket(workspace) === before) {
        const market = botMarket(workspace);
        if (market === symbol) return 'changed';
        // Bot Builder put the bot's own market back, and nothing else changed.
        if (market === old_symbol) return 'refused';
    }
    if (restore) {
        try {
            await restore();
            await settle(workspace, quiet_ms, max_ms);
            if (botMarket(workspace) === old_symbol && everythingButTheMarket(workspace) === before) return 'put_back';
        } catch {
            // Not put back: 'changed_more' says so.
        }
    }
    return 'changed_more';
};

/**
 * The program Run would run (DBot.generateCode()), but signed in with no account: the Trade parameters block's
 * code gets '' instead of the account token (tradeDefinitionCode), so the token never reaches the test.
 */
export const generateTestCode = (dbot: TTestDbot): string => {
    const generator = (window.Blockly as unknown as { JavaScript: { javascriptGenerator: TGenerator } }).JavaScript
        .javascriptGenerator;
    const run_code = generator.forBlock.trade_definition;
    generator.forBlock.trade_definition = block => tradeDefinitionCode(block, '');
    try {
        return dbot.generateCode();
    } finally {
        generator.forBlock.trade_definition = run_code;
    }
};

export type TBotSetting = {
    /** The number block that holds it. */
    id: string;
    /** The variable it sets, e.g. "Take Profit". */
    name: string;
    value: number;
};

/**
 * The bot's settings: the numbers its Trade parameters block's Initialization sets variables to, where the bot never
 * changes that variable anywhere else (Take Profit, Initial Stake, Martingale…). Variables it does change, such as
 * a count of losses that starts at 0, are its working state, not settings, and are left out.
 */
export const readSettings = (workspace: TTestWorkspace): TBotSetting[] => {
    const definition = tradeDefinition(workspace);
    if (!definition) return [];
    const initialization: TBlock[] = [];
    for (let block = definition.getInputTargetBlock('INITIALIZATION'); block; block = block.getNextBlock()) {
        initialization.push(block);
    }
    const in_initialization = new Set(initialization.map(block => block.id));
    const set_count = new Map<string, number>();
    workspace.getAllBlocks(false).forEach(block => {
        if (block.type !== 'variables_set' && block.type !== 'math_change') return;
        const variable = block.getFieldValue('VAR') ?? '';
        // Changed outside Initialization: never a setting.
        const weight = in_initialization.has(block.id) ? 1 : Infinity;
        set_count.set(variable, (set_count.get(variable) ?? 0) + weight);
    });
    return initialization.flatMap(block => {
        if (block.type !== 'variables_set' || block.isEnabled?.() === false) return [];
        const variable = block.getFieldValue('VAR') ?? '';
        const number_block = block.getInputTargetBlock('VALUE');
        if (!number_block || number_block.type !== 'math_number' || set_count.get(variable) !== 1) return [];
        const value = Number(number_block.getFieldValue('NUM'));
        if (!Number.isFinite(value)) return [];
        return [{ id: number_block.id, name: workspace.getVariableById(variable)?.name ?? variable, value }];
    });
};

/** Puts a setting's new value in its block, as typing it in Bot Builder would. Returns the value the block took. */
export const changeSetting = (workspace: TTestWorkspace, id: string, value: number): number | null => {
    const block = workspace.getBlockById(id);
    if (!block || block.type !== 'math_number' || !Number.isFinite(value)) return null;
    block.setFieldValue(String(value), 'NUM');
    const taken = Number(block.getFieldValue('NUM'));
    return Number.isFinite(taken) ? taken : null;
};
