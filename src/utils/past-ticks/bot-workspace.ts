import { tradeDefinitionCode } from '@/external/bot-skeleton/scratch/blocks/Binary/Trade Definition/trade-definition-code';

// What the past-ticks test reads from, and changes in, the bot open in Bot Builder: the bot's code (as Run gets it,
// without the account token), its market, and the numbers its Trade parameters block starts with (its settings).

type TBlock = {
    id: string;
    type: string;
    getInputTargetBlock: (name: string) => TBlock | null;
    getNextBlock: () => TBlock | null;
    getFieldValue: (name: string) => string | null;
    setFieldValue: (value: string, name: string) => void;
    getChildByType?: (type: string) => TBlock | null;
    isEnabled?: () => boolean;
};
export type TTestWorkspace = {
    getAllBlocks: (ordered: boolean) => TBlock[];
    getBlockById: (id: string) => TBlock | null;
    getVariableById: (id: string) => { name: string } | null;
};
type TGenerator = { forBlock: Record<string, (block: TBlock) => string> };
export type TTestDbot = { generateCode: () => string; shouldRunBot: () => boolean };

const tradeDefinition = (workspace: TTestWorkspace) =>
    workspace.getAllBlocks(false).find(block => block.type === 'trade_definition' && block.isEnabled?.() !== false);

/** The market the bot trades (its Trade parameters block), or null if it has none. */
export const botMarket = (workspace: TTestWorkspace): string | null =>
    tradeDefinition(workspace)?.getChildByType?.('trade_definition_market')?.getFieldValue('SYMBOL_LIST') ?? null;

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
