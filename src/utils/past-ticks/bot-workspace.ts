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

const contractTypeBlock = (workspace: TTestWorkspace) =>
    tradeDefinition(workspace)?.getChildByType?.('trade_definition_contracttype') ?? null;

/** Whether a dropdown offers the value it holds. */
const offersItsValue = (block: TBlock | null, field: string) => {
    const value = block?.getFieldValue(field);
    return (
        !value ||
        !!block
            ?.getField?.(field)
            ?.getOptions?.(false)
            ?.some(([, option]) => option === value)
    );
};

/**
 * Resolves once Bot Builder has filled the lists of the bot's market and contract type blocks (each offers the
 * value the bot holds): a freshly loaded bot's blocks get them a moment after they are made. Gives up after
 * timeout_ms, when the lists may still be empty.
 */
export const listsFilled = async (
    workspace: TTestWorkspace,
    { timeout_ms = 5000, every_ms = 100 }: { timeout_ms?: number; every_ms?: number } = {}
) => {
    const started = Date.now();
    const filled = () =>
        offersItsValue(marketBlock(workspace), 'SYMBOL_LIST') &&
        offersItsValue(contractTypeBlock(workspace), 'TYPE_LIST');
    while (!filled() && Date.now() - started < timeout_ms) {
        await new Promise(resolve => setTimeout(resolve, every_ms));
    }
};

const PURCHASE_BLOCKS = ['purchase', 'purchase_pair'];
const isPurchaseChoice = (block_type: string, field_name: string) =>
    PURCHASE_BLOCKS.includes(block_type) && field_name.startsWith('PURCHASE_LIST');

/** What the bot's purchase blocks buy, in order. */
const purchases = (workspace: TTestWorkspace) =>
    workspace
        .getAllBlocks(false)
        .filter(block => PURCHASE_BLOCKS.includes(block.type) && block.isEnabled?.() !== false)
        .flatMap(block =>
            (block.inputList ?? []).flatMap(input =>
                input.fieldRow
                    .filter(field => field.name && isPurchaseChoice(block.type, field.name))
                    .map(field => String(field.getValue()))
            )
        );

export type TContractTypeOption = { value: string; name: string };
export type TBotContractTypes = {
    /** The bot's contract type: one contract, such as DIGITOVER, or 'both' when its own blocks pick one each time. */
    value: string;
    /** The single contracts of the bot's trade type, with Bot Builder's names: Over and Under. */
    options: TContractTypeOption[];
    /** What its purchase blocks buy, each once. */
    bought: TContractTypeOption[];
};

/** The contract type set in the bot's Trade parameters block, the others of its trade type, and what it buys. */
export const botContractTypes = (workspace: TTestWorkspace): TBotContractTypes | null => {
    const block = contractTypeBlock(workspace);
    if (!block) return null;
    const options = (block.getField?.('TYPE_LIST')?.getOptions?.(false) ?? []).flatMap(([name, value]) =>
        typeof name === 'string' && name && value && value !== 'both' && value !== 'na' ? [{ value, name }] : []
    );
    const bought = Array.from(new Set(purchases(workspace)))
        .filter(value => value && value !== 'na')
        .map(value => ({ value, name: options.find(option => option.value === value)?.name ?? value }));
    return { value: block.getFieldValue('TYPE_LIST') ?? '', options, bought };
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

/** The fields a change may set: [block type, field name]. */
type TMayChange = (block_type: string, field_name: string) => boolean;

/** Every field of every block but those the change may set: what it must leave as it was. */
const everythingBut = (workspace: TTestWorkspace, may_change: TMayChange) =>
    JSON.stringify(
        workspace
            .getAllBlocks(false)
            .map(block => [
                block.id,
                block.type,
                (block.inputList ?? []).flatMap(input =>
                    input.fieldRow
                        .filter(field => field.name && !may_change(block.type, field.name))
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

export type TBotChange = 'unchanged' | 'changed' | 'refused' | 'put_back' | 'changed_more';
type TChangeOptions = { restore?: () => Promise<unknown>; quiet_ms?: number; max_ms?: number };
type TChange = {
    may_change: TMayChange;
    /** Makes the change; false when Bot Builder doesn't take it. */
    apply: () => boolean;
    /** The bot as the change wants it. */
    done: () => boolean;
    /** The bot as it was before. */
    undone: () => boolean;
};

/**
 * Makes one change to the bot, waits for Bot Builder's blocks to finish updating for it, and checks that only the
 * fields `may_change` names changed: then 'changed'. Should Bot Builder change anything else all the same,
 * `restore` (loading the bot as it was) puts it back: 'put_back' once it is exactly as before, 'changed_more' when
 * it isn't.
 */
const changeBot = async (
    workspace: TTestWorkspace,
    { may_change, apply, done, undone }: TChange,
    { restore, quiet_ms = 500, max_ms = 10000 }: TChangeOptions
): Promise<TBotChange> => {
    const before = everythingBut(workspace, may_change);
    if (!apply()) return 'refused';
    await settle(workspace, quiet_ms, max_ms);
    if (everythingBut(workspace, may_change) === before) {
        if (done()) return 'changed';
        // Bot Builder put back what the bot had, and nothing else changed.
        if (undone()) return 'refused';
    }
    if (restore) {
        try {
            await restore();
            await settle(workspace, quiet_ms, max_ms);
            if (undone() && everythingBut(workspace, may_change) === before) return 'put_back';
        } catch {
            // Not put back: 'changed_more' says so.
        }
    }
    return 'changed_more';
};

/**
 * Sets the bot's market as loading the bot with that market would. The change is in a "dbot-load" event group, as
 * Bot Builder's own loads are: its blocks then keep the bot's other choices (contract type, duration, prediction),
 * where a market picked by hand resets them, the contract type to "Both".
 */
export const changeMarket = async (
    workspace: TTestWorkspace,
    symbol: string,
    options: TChangeOptions = {}
): Promise<TBotChange> => {
    const block = marketBlock(workspace);
    if (!block) return 'refused';
    const old_symbol = block.getFieldValue('SYMBOL_LIST');
    if (old_symbol === symbol) return 'unchanged';
    if (!marketOptions(workspace).some(option => option.symbol === symbol)) return 'refused';
    return changeBot(
        workspace,
        {
            may_change: (type, name) => type === 'trade_definition_market' && name === 'SYMBOL_LIST',
            apply: () => {
                const events = (
                    window as unknown as { Blockly?: { Events?: { setGroup: (group: string | boolean) => void } } }
                ).Blockly?.Events;
                events?.setGroup(`dbot-load-past-ticks-${Date.now()}`);
                try {
                    block.setFieldValue(symbol, 'SYMBOL_LIST');
                } finally {
                    events?.setGroup(false);
                }
                return block.getFieldValue('SYMBOL_LIST') === symbol;
            },
            done: () => botMarket(workspace) === symbol,
            undone: () => botMarket(workspace) === old_symbol,
        },
        options
    );
};

/**
 * Sets the bot's contract type as picking it in its Trade parameters block does: Bot Builder then switches its
 * purchase blocks to it, since one contract type leaves them nothing else to buy (Over to Under: every purchase
 * buys Under). Only for a bot of one contract type, to another of its trade type ('refused' otherwise): a bot set
 * to "Both" picks the contract in its own blocks.
 */
export const changeContractType = async (
    workspace: TTestWorkspace,
    contract_type: string,
    options: TChangeOptions = {}
): Promise<TBotChange> => {
    const block = contractTypeBlock(workspace);
    const types = botContractTypes(workspace);
    if (!block || !types) return 'refused';
    const old_type = types.value;
    if (old_type === contract_type) return 'unchanged';
    if (old_type === 'both' || !types.options.some(option => option.value === contract_type)) return 'refused';
    const bought_before = JSON.stringify(purchases(workspace));
    const contractType = () => contractTypeBlock(workspace)?.getFieldValue('TYPE_LIST');
    return changeBot(
        workspace,
        {
            may_change: (type, name) =>
                (type === 'trade_definition_contracttype' && name === 'TYPE_LIST') || isPurchaseChoice(type, name),
            apply: () => {
                block.setFieldValue(contract_type, 'TYPE_LIST');
                return block.getFieldValue('TYPE_LIST') === contract_type;
            },
            done: () =>
                contractType() === contract_type && purchases(workspace).every(bought => bought === contract_type),
            undone: () => contractType() === old_type && JSON.stringify(purchases(workspace)) === bought_before,
        },
        options
    );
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
