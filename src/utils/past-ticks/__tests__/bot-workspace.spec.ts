import {
    botContractTypes,
    botMarket,
    botTradeType,
    changeContractType,
    changeMarket,
    changeSetting,
    generateTestCode,
    listsFilled,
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
type TFieldChange = (block: TFakeBlock, name: string) => void;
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

const OVER_UNDER: [string, string][] = [
    ['Both', 'both'],
    ['Over', 'DIGITOVER'],
    ['Under', 'DIGITUNDER'],
];
/**
 * A bot that buys Over only, as Bot 2 does: its contract type set to Over, and two purchase blocks buying it, with
 * a duration of 1 tick. Bot Builder's purchase blocks follow the contract type: `follow` stands in for them.
 */
const overBot = ({ follow = true, onFieldChange }: { follow?: boolean; onFieldChange?: TFieldChange } = {}) => {
    const market = block('trade_definition_market', { SYMBOL_LIST: 'R_25' });
    market.options = { SYMBOL_LIST: CONTINUOUS_INDICES };
    const contract_type = block('trade_definition_contracttype', { TYPE_LIST: 'DIGITOVER' });
    contract_type.options = { TYPE_LIST: OVER_UNDER };
    const buy = () => {
        const purchase = block('purchase', { PURCHASE_LIST: 'DIGITOVER' });
        purchase.options = { PURCHASE_LIST: OVER_UNDER.slice(1) };
        return purchase;
    };
    const purchases = [buy(), buy()];
    const duration = block('math_number_positive', { NUM: '1' });
    const trade_options = block('trade_definition_tradeoptions', { DURATIONTYPE_LIST: 't' }, { DURATION: duration });
    const definition = block(
        'trade_definition',
        {},
        { MARKET: market, CONTRACTTYPE: contract_type, SUBMARKET: trade_options }
    );
    const before = block('before_purchase', {}, { STACK: chain(...purchases) });
    const bot = {
        workspace: makeWorkspace(
            [definition, before],
            {},
            {
                onFieldChange: (changed, name) => {
                    if (follow && changed.type === 'trade_definition_contracttype' && name === 'TYPE_LIST') {
                        // As Bot Builder's purchase blocks do, a moment later: buy the one contract left.
                        setTimeout(() => {
                            purchases.forEach(purchase => {
                                purchase.fields.PURCHASE_LIST = changed.fields.TYPE_LIST;
                            });
                            bot.workspace.fire();
                        }, 50);
                    }
                    onFieldChange?.(changed, name);
                },
            }
        ),
        market,
        contract_type,
        purchases,
        duration,
    };
    return bot;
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

    it("waits for Bot Builder to fill a freshly loaded bot's market and contract type lists", async () => {
        jest.useFakeTimers();
        const { workspace, market, contract_type } = overBot();
        // Just made: the lists hold nothing yet; Bot Builder fills them a moment apart.
        market.options = { SYMBOL_LIST: [['', '']] };
        contract_type.options = { TYPE_LIST: [['', '']] };
        setTimeout(() => {
            market.options = { SYMBOL_LIST: CONTINUOUS_INDICES };
        }, 250);
        setTimeout(() => {
            contract_type.options = { TYPE_LIST: OVER_UNDER };
        }, 450);
        let filled = false;
        listsFilled(workspace, { every_ms: 100 }).then(() => {
            filled = true;
        });
        await jest.advanceTimersByTimeAsync(400);
        expect(filled).toBe(false);
        await jest.advanceTimersByTimeAsync(100);
        expect(filled).toBe(true);
        expect(marketOptions(workspace)).toHaveLength(4);
        expect(botContractTypes(workspace)?.options).toHaveLength(2);
        // Lists that never come: it stops waiting, with nothing to pick.
        market.options = { SYMBOL_LIST: [['', '']] };
        let given_up = false;
        listsFilled(workspace, { timeout_ms: 1000, every_ms: 100 }).then(() => {
            given_up = true;
        });
        await jest.advanceTimersByTimeAsync(1100);
        expect(given_up).toBe(true);
        expect(marketOptions(workspace)).toEqual([]);
        jest.useRealTimers();
    });

    it('reads the contract type the bot is set to, the others of its trade type, and what it buys', () => {
        const { workspace, purchases } = overBot();
        expect(botContractTypes(workspace)).toEqual({
            value: 'DIGITOVER',
            options: [
                { value: 'DIGITOVER', name: 'Over' },
                { value: 'DIGITUNDER', name: 'Under' },
            ],
            bought: [{ value: 'DIGITOVER', name: 'Over' }],
        });
        purchases[1].fields.PURCHASE_LIST = 'DIGITUNDER';
        expect(botContractTypes(workspace)?.bought.map(option => option.name)).toEqual(['Over', 'Under']);
        expect(botContractTypes(bot2Like())).toBeNull();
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

    describe('changing the contract type', () => {
        beforeEach(() => jest.useFakeTimers());
        afterEach(() => jest.useRealTimers());

        it('sets it as picking it in Bot Builder does: every purchase then buys it', async () => {
            const { workspace, contract_type, purchases } = overBot();
            const result = changeContractType(workspace, 'DIGITUNDER', { quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(600);
            await expect(result).resolves.toBe('changed');
            expect(contract_type.fields.TYPE_LIST).toBe('DIGITUNDER');
            expect(purchases.map(purchase => purchase.fields.PURCHASE_LIST)).toEqual(['DIGITUNDER', 'DIGITUNDER']);
        });

        it('leaves the one it already has, and refuses one that is not of its trade type', async () => {
            const { workspace, contract_type } = overBot();
            const restore = jest.fn();
            await expect(changeContractType(workspace, 'DIGITOVER', { restore })).resolves.toBe('unchanged');
            await expect(changeContractType(workspace, 'DIGITEVEN', { restore })).resolves.toBe('refused');
            await expect(changeContractType(workspace, 'both', { restore })).resolves.toBe('refused');
            expect(contract_type.fields.TYPE_LIST).toBe('DIGITOVER');
            expect(restore).not.toHaveBeenCalled();
        });

        it('refuses a bot set to Both: its own blocks pick what to buy', async () => {
            const { workspace, contract_type } = overBot();
            contract_type.fields.TYPE_LIST = 'both';
            await expect(changeContractType(workspace, 'DIGITUNDER')).resolves.toBe('refused');
            expect(contract_type.fields.TYPE_LIST).toBe('both');
        });

        it("puts the bot back when its purchases don't follow, or Bot Builder changes more", async () => {
            const stuck = overBot({ follow: false });
            const put = jest.fn(async () => {
                stuck.contract_type.fields.TYPE_LIST = 'DIGITOVER';
            });
            const not_followed = changeContractType(stuck.workspace, 'DIGITUNDER', { restore: put, quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(1200);
            await expect(not_followed).resolves.toBe('put_back');
            expect(put).toHaveBeenCalledTimes(1);

            const more = overBot({
                onFieldChange: (changed, name) => {
                    if (changed.type === 'trade_definition_contracttype' && name === 'TYPE_LIST') {
                        setTimeout(() => {
                            more.duration.fields.NUM = '5';
                            more.workspace.fire();
                        }, 100);
                    }
                },
            });
            const changed_more = changeContractType(more.workspace, 'DIGITUNDER', { quiet_ms: 500 });
            await jest.advanceTimersByTimeAsync(700);
            await expect(changed_more).resolves.toBe('changed_more');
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
