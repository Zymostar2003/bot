import { botMarket, changeSetting, generateTestCode, readSettings, TTestWorkspace } from '../bot-workspace';

jest.mock('@/external/bot-skeleton/scratch/blocks/Binary/Trade Definition/trade-definition-code', () => ({
    tradeDefinitionCode: (_block: unknown, account: string) => `Bot.init('${account}', {});`,
}));

// A tiny stand-in for Blockly blocks: enough for the Trade parameters block, its Initialization and the variables.
type TFakeBlock = {
    id: string;
    type: string;
    fields: Record<string, string>;
    inputs: Record<string, TFakeBlock>;
    next?: TFakeBlock;
    enabled?: boolean;
};
const makeWorkspace = (blocks: TFakeBlock[], variables: Record<string, string>): TTestWorkspace => {
    const all: TFakeBlock[] = [];
    const walk = (block?: TFakeBlock) => {
        if (!block) return;
        all.push(block);
        Object.values(block.inputs).forEach(walk);
        walk(block.next);
    };
    blocks.forEach(walk);
    const wrap = (block: TFakeBlock | undefined): ReturnType<TTestWorkspace['getBlockById']> =>
        block
            ? {
                  id: block.id,
                  type: block.type,
                  getInputTargetBlock: name => wrap(block.inputs[name]),
                  getNextBlock: () => wrap(block.next),
                  getFieldValue: name => block.fields[name] ?? null,
                  setFieldValue: (value, name) => {
                      // FieldNumber keeps numbers only.
                      block.fields[name] = Number.isFinite(Number(value)) ? String(Number(value)) : block.fields[name];
                  },
                  getChildByType: type => wrap(all.find(child => child.type === type)),
                  isEnabled: () => block.enabled !== false,
              }
            : null;
    return {
        getAllBlocks: () => all.map(block => wrap(block)!),
        getBlockById: id => wrap(all.find(block => block.id === id)),
        getVariableById: id => (variables[id] ? { name: variables[id] } : null),
    };
};
let next_id = 0;
const block = (
    type: string,
    fields: Record<string, string> = {},
    inputs: Record<string, TFakeBlock> = {}
): TFakeBlock => ({
    id: `b${++next_id}`,
    type,
    fields,
    inputs,
});
const number = (value: number) => block('math_number', { NUM: String(value) });
const set = (variable: string, value: TFakeBlock) => block('variables_set', { VAR: variable }, { VALUE: value });
const chain = (...blocks: TFakeBlock[]) => {
    blocks.forEach((item, k) => {
        item.next = blocks[k + 1];
    });
    return blocks[0];
};

const bot2Like = () => {
    const take_profit = set('tp', number(3));
    const initialization = chain(
        set('initial', number(1)),
        set('stake', block('variables_get', { VAR: 'initial' })),
        set('steps', number(0)),
        set('wait', block('math_arithmetic')),
        take_profit,
        set('disabled', number(5))
    );
    initialization.next!.next!.next!.next!.next!.enabled = false;
    const definition = block(
        'trade_definition',
        {},
        { INITIALIZATION: initialization, MARKET: block('trade_definition_market', { SYMBOL_LIST: 'R_25' }) }
    );
    // After Purchase changes the stake and the step count: they're working state, not settings.
    const after = block(
        'after_purchase',
        {},
        { STACK: chain(set('steps', number(1)), block('math_change', { VAR: 'stake' })) }
    );
    return makeWorkspace([definition, after], {
        initial: 'Initial Stake',
        stake: 'Stake',
        steps: 'Recovery Steps',
        wait: 'Wait',
        tp: 'Take Profit',
        disabled: 'Disabled',
    });
};

describe('past-ticks test on the open bot', () => {
    it('lists the numbers the bot starts with and never changes as its settings', () => {
        const workspace = bot2Like();
        expect(readSettings(workspace).map(({ name, value }) => [name, value])).toEqual([
            ['Initial Stake', 1],
            ['Take Profit', 3],
        ]);
        expect(botMarket(workspace)).toBe('R_25');
    });

    it('changes a setting in its block, as typing it in Bot Builder would', () => {
        const workspace = bot2Like();
        const [, take_profit] = readSettings(workspace);
        expect(changeSetting(workspace, take_profit.id, 5)).toBe(5);
        expect(readSettings(workspace)[1].value).toBe(5);
        expect(changeSetting(workspace, take_profit.id, Number.NaN)).toBeNull();
        expect(changeSetting(workspace, 'nothing', 1)).toBeNull();
    });

    it("generates Run's code without the account token, and leaves Run's generator as it was", () => {
        const run_generator = jest.fn(() => "Bot.init('a1-SECRET', {});");
        (window as unknown as { Blockly: unknown }).Blockly = {
            JavaScript: { javascriptGenerator: { forBlock: { trade_definition: run_generator } } },
        };
        const generator = (
            window as unknown as {
                Blockly: { JavaScript: { javascriptGenerator: { forBlock: Record<string, (b: unknown) => string> } } };
            }
        ).Blockly.JavaScript.javascriptGenerator;
        const dbot = {
            shouldRunBot: () => true,
            generateCode: () => `WRAPPER ${generator.forBlock.trade_definition({})} END`,
        };
        expect(generateTestCode(dbot)).toBe("WRAPPER Bot.init('', {}); END");
        expect(generator.forBlock.trade_definition).toBe(run_generator);
        const failing = {
            ...dbot,
            generateCode: () => {
                throw new Error('broken block');
            },
        };
        expect(() => generateTestCode(failing)).toThrow('broken block');
        expect(generator.forBlock.trade_definition).toBe(run_generator);
    });
});
