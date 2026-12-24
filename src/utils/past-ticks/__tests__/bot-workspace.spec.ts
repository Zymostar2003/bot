import {
    botMarket,
    botTradeType,
    changeMarket,
    changeSetting,
    generateTestCode,
    loadedMarketOptions,
    marketOptions,
    offersTradeType,
    readSettings,
    TContractsFor,
    TTestWorkspace,
} from '../bot-workspace';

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
    /** A dropdown's options: it takes only these values. */
    options?: Record<string, [string, string][]>;
};
type TEvent = { isUiEvent?: boolean };
const makeWorkspace = (
    blocks: TFakeBlock[],
    variables: Record<string, string>,
    { onFieldChange }: { onFieldChange?: (block: TFakeBlock, name: string) => void } = {}
) => {
    const listeners = new Set<(event: TEvent) => void>();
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
                      const options = block.options?.[name];
                      if (options) {
                          // A dropdown keeps one of its options only.
                          if (options.some(([, option]) => option === value)) block.fields[name] = value;
                      } else {
                          // FieldNumber keeps numbers only.
                          block.fields[name] = Number.isFinite(Number(value))
                              ? String(Number(value))
                              : block.fields[name];
                      }
                      onFieldChange?.(block, name);
                  },
                  getChildByType: type => wrap(all.find(child => child.type === type)),
                  getField: name =>
                      name in block.fields
                          ? { name, getValue: () => block.fields[name], getOptions: () => block.options?.[name] ?? [] }
                          : null,
                  inputList: [
                      {
                          fieldRow: Object.keys(block.fields).map(name => ({
                              name,
                              getValue: () => block.fields[name],
                          })),
                      },
                  ],
                  isEnabled: () => block.enabled !== false,
              }
            : null;
    const workspace: TTestWorkspace = {
        getAllBlocks: () => all.map(block => wrap(block)!),
        getBlockById: id => wrap(all.find(block => block.id === id)),
        getVariableById: id => (variables[id] ? { name: variables[id] } : null),
        addChangeListener: listener => listeners.add(listener),
        removeChangeListener: listener => {
            listeners.delete(listener);
        },
    };
    /** A workspace event, as Blockly fires one after a block changes. */
    const fire = (event: TEvent = {}) => listeners.forEach(listener => listener(event));
    return Object.assign(workspace, { fire, listeners });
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

const CONTINUOUS_INDICES: [string, string][] = [
    ['Volatility 10 (1s) Index', '1HZ10V'],
    ['Volatility 10 Index', 'R_10'],
    ['Volatility 25 Index', 'R_25'],
    ['Volatility 100 Index', 'R_100'],
];
/**
 * A bot buying Over/Under on R_25, whose market block offers the Continuous Indices, with a duration of 5 ticks in
 * its trade options.
 */
const onR25 = (onFieldChange?: (block: TFakeBlock, name: string) => void) => {
    const market = block('trade_definition_market', {
        MARKET_LIST: 'synthetic_index',
        SUBMARKET_LIST: 'random_index',
        SYMBOL_LIST: 'R_25',
    });
    market.options = { SYMBOL_LIST: CONTINUOUS_INDICES };
    const trade_type = block('trade_definition_tradetype', {
        TRADETYPECAT_LIST: 'digits',
        TRADETYPE_LIST: 'overunder',
    });
    trade_type.options = {
        TRADETYPE_LIST: [
            ['Even/Odd', 'evenodd'],
            ['Over/Under', 'overunder'],
        ],
    };
    const duration = block('math_number_positive', { NUM: '5' });
    const options = block('trade_definition_tradeoptions', { DURATIONTYPE_LIST: 't' }, { DURATION: duration });
    const definition = block('trade_definition', {}, { MARKET: market, TRADETYPE: trade_type, SUBMARKET: options });
    return { workspace: makeWorkspace([definition], {}, { onFieldChange }), market, trade_type, duration };
};

/** Bot Builder's store of contracts, for a few markets: Range Break offers Multipliers only, R_10's answer failed. */
const CONTRACTS: TContractsFor = {
    getContractsFor: async symbol => (symbol === 'R_10' ? [] : [{ contract_category: 'digits' }]),
    getTradeTypeCategories: async (_market, _submarket, symbol) =>
        symbol === 'RB100'
            ? [['Multipliers', 'multiplier']]
            : [
                  ['Up/Down', 'callput'],
                  ['Digits', 'digits'],
              ],
    getTradeTypes: async (_market, _submarket, symbol, category) => {
        if (category !== 'digits') return [['Rise/Fall', 'callput']];
        return symbol === 'R_75'
            ? [['Even/Odd', 'evenodd']]
            : [
                  ['Even/Odd', 'evenodd'],
                  ['Over/Under', 'overunder'],
              ];
    },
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

    it("lists the markets Bot Builder offers in the bot's market block", () => {
        const { workspace, market } = onR25();
        expect(marketOptions(workspace)).toEqual([
            { symbol: '1HZ10V', name: 'Volatility 10 (1s) Index' },
            { symbol: 'R_10', name: 'Volatility 10 Index' },
            { symbol: 'R_25', name: 'Volatility 25 Index' },
            { symbol: 'R_100', name: 'Volatility 100 Index' },
        ]);
        market.options = { SYMBOL_LIST: [['Not available', 'na']] };
        expect(marketOptions(workspace)).toEqual([]);
    });

    it('reads the kind of contract the bot buys, with its name in Bot Builder', () => {
        const { workspace } = onR25();
        expect(botTradeType(workspace)).toEqual({
            market: 'synthetic_index',
            submarket: 'random_index',
            category: 'digits',
            trade_type: 'overunder',
            name: 'Over/Under',
        });
        expect(botTradeType(bot2Like())).toBeNull();
    });

    it("asks, as Bot Builder's trade type block does, whether a market offers the bot's kind of contract", async () => {
        const trade = botTradeType(onR25().workspace)!;
        await expect(offersTradeType(CONTRACTS, trade, 'R_100')).resolves.toBe(true);
        // Bot Builder would switch the bot to Multipliers on Range Break, or to Even/Odd here.
        await expect(offersTradeType(CONTRACTS, trade, 'RB100')).resolves.toBe(false);
        await expect(offersTradeType(CONTRACTS, trade, 'R_75')).resolves.toBe(false);
        // No contracts at all: Deriv's answer failed, which says nothing about the market.
        await expect(offersTradeType(CONTRACTS, trade, 'R_10')).resolves.toBeNull();
    });

    it("waits for Bot Builder to fill a freshly loaded bot's market list", async () => {
        jest.useFakeTimers();
        const { workspace, market } = onR25();
        const filled = market.options!.SYMBOL_LIST;
        market.options = { SYMBOL_LIST: [['', '']] };
        setTimeout(() => {
            market.options = { SYMBOL_LIST: filled };
        }, 250);
        let found: unknown = null;
        loadedMarketOptions(workspace, { every_ms: 100 }).then(options => {
            found = options;
        });
        await jest.advanceTimersByTimeAsync(200);
        expect(found).toBeNull();
        await jest.advanceTimersByTimeAsync(100);
        expect(found).toHaveLength(4);
        // A list that never comes: it gives up and offers nothing to pick.
        market.options = { SYMBOL_LIST: [['', '']] };
        let given_up: unknown = null;
        loadedMarketOptions(workspace, { timeout_ms: 1000, every_ms: 100 }).then(options => {
            given_up = options;
        });
        await jest.advanceTimersByTimeAsync(1100);
        expect(given_up).toEqual([]);
        jest.useRealTimers();
    });

    describe('changing the market', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it('sets it in the market block, once Bot Builder has finished updating the bot', async () => {
            const { workspace, market } = onR25((changed, name) => {
                if (changed.type !== 'trade_definition_market' || name !== 'SYMBOL_LIST') return;
                // Bot Builder's blocks update themselves for the new market, a moment apart.
                setTimeout(() => workspace.fire(), 100);
                setTimeout(() => workspace.fire({ isUiEvent: true }), 200);
                setTimeout(() => workspace.fire(), 300);
            });
            let outcome = '';
            changeMarket(workspace, 'R_100', { quiet_ms: 500 }).then(result => {
                outcome = result;
            });
            await jest.advanceTimersByTimeAsync(799);
            expect(market.fields.SYMBOL_LIST).toBe('R_100');
            // Still waiting: the last change was 499 ms ago (a UI event doesn't count).
            expect(outcome).toBe('');
            await jest.advanceTimersByTimeAsync(1);
            expect(outcome).toBe('changed');
            expect(workspace.listeners.size).toBe(0);
        });

        it("changes it the way Bot Builder's loads do, so its blocks keep the bot's other choices", async () => {
            let group: string | boolean = false;
            let group_of_the_change: string | boolean = '';
            const blockly = (window as unknown as { Blockly?: unknown }).Blockly;
            (window as unknown as { Blockly: unknown }).Blockly = {
                Events: {
                    setGroup: (next: string | boolean) => {
                        group = next;
                    },
                },
            };
            const { workspace } = onR25((_changed, name) => {
                if (name === 'SYMBOL_LIST') group_of_the_change = group;
            });
            const result = changeMarket(workspace, 'R_100', { quiet_ms: 10 });
            await jest.advanceTimersByTimeAsync(20);
            await expect(result).resolves.toBe('changed');
            expect(group_of_the_change).toMatch(/^dbot-load/);
            expect(group).toBe(false);
            (window as unknown as { Blockly?: unknown }).Blockly = blockly;
        });

        it('leaves the market it already trades as it is', async () => {
            const { workspace } = onR25();
            const restore = jest.fn();
            await expect(changeMarket(workspace, 'R_25', { restore })).resolves.toBe('unchanged');
            expect(restore).not.toHaveBeenCalled();
        });

        it('refuses a market Bot Builder does not offer for the bot', async () => {
            const { workspace, market } = onR25();
            await expect(changeMarket(workspace, 'frxEURUSD')).resolves.toBe('refused');
            expect(market.fields.SYMBOL_LIST).toBe('R_25');
        });

        /** A bot whose trade options Bot Builder changes too when the market changes: the duration to 1. */
        const changingMore = () => {
            const bot = onR25((changed, name) => {
                if (changed.type !== 'trade_definition_market' || name !== 'SYMBOL_LIST') return;
                if (changed.fields.SYMBOL_LIST === 'R_25') return;
                setTimeout(() => {
                    bot.duration.fields.NUM = '1';
                    bot.workspace.fire();
                }, 100);
            });
            return bot;
        };

        it('puts the bot back as it was when Bot Builder changes more than the market', async () => {
            const { workspace, market, duration } = changingMore();
            const restore = jest.fn(async () => {
                // Loading the bot as it was, from before the change.
                market.fields.SYMBOL_LIST = 'R_25';
                duration.fields.NUM = '5';
                setTimeout(() => workspace.fire(), 50);
            });
            const result = changeMarket(workspace, '1HZ10V', { restore, quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(600);
            expect(restore).toHaveBeenCalledTimes(1);
            await jest.advanceTimersByTimeAsync(600);
            await expect(result).resolves.toBe('put_back');
            expect([market.fields.SYMBOL_LIST, duration.fields.NUM]).toEqual(['R_25', '5']);
            expect(workspace.listeners.size).toBe(0);
        });

        it("says so when it can't put the bot back", async () => {
            const nothing = changingMore();
            const without = changeMarket(nothing.workspace, '1HZ10V', { quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(600);
            await expect(without).resolves.toBe('changed_more');

            const failing = changingMore();
            const restore = jest.fn(async () => {
                throw new Error('Bot Builder is not ready yet.');
            });
            const failed = changeMarket(failing.workspace, '1HZ10V', { restore, quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(600);
            await expect(failed).resolves.toBe('changed_more');

            // Put back on its market, but not as it was.
            const partly = changingMore();
            const halfway = changeMarket(partly.workspace, '1HZ10V', {
                restore: async () => {
                    partly.market.fields.SYMBOL_LIST = 'R_25';
                },
                quiet_ms: 500,
            });
            await jest.advanceTimersByTimeAsync(1200);
            await expect(halfway).resolves.toBe('changed_more');
        });

        it("says Bot Builder refused it when Bot Builder puts back the bot's own market, and nothing else", async () => {
            const { workspace, market } = onR25((changed, name) => {
                if (changed.type !== 'trade_definition_market' || name !== 'SYMBOL_LIST') return;
                setTimeout(() => {
                    market.fields.SYMBOL_LIST = 'R_25';
                    workspace.fire();
                }, 100);
            });
            const restore = jest.fn();
            const result = changeMarket(workspace, 'R_100', { restore, quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(600);
            await expect(result).resolves.toBe('refused');
            expect(restore).not.toHaveBeenCalled();
        });

        it('stops waiting for a bot that keeps changing', async () => {
            const { workspace } = onR25((changed, name) => {
                if (changed.type === 'trade_definition_market' && name === 'SYMBOL_LIST') {
                    setInterval(() => workspace.fire(), 100);
                }
            });
            let outcome = '';
            changeMarket(workspace, 'R_10', { quiet_ms: 500, max_ms: 3000 }).then(result => {
                outcome = result;
            });
            await jest.advanceTimersByTimeAsync(2999);
            expect(outcome).toBe('');
            await jest.advanceTimersByTimeAsync(1);
            expect(outcome).toBe('changed');
            jest.clearAllTimers();
        });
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
