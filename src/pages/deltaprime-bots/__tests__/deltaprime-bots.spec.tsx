import fs from 'fs';
import path from 'path';
import { getContractTypeOptions } from '@/external/bot-skeleton/scratch/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DeltaprimeBots from '../deltaprime-bots';

const mockSetActiveTab = jest.fn();
const mockLoad = jest.fn();

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ dashboard: { setActiveTab: mockSetActiveTab } }),
}));

jest.mock('@/external/bot-skeleton', () => ({
    load: (...args: unknown[]) => mockLoad(...args),
    save_types: { UNSAVED: 'unsaved' },
}));

jest.mock('../bots', () => ({
    DELTAPRIME_BOTS: [
        {
            id: 'universal-risk-manager',
            name: 'Universal Risk Manager',
            description: 'Test bot',
            badge: 'PREMIUM',
            loadXml: () => Promise.resolve('<xml is_dbot="true"><block type="trade_definition"/></xml>'),
        },
    ],
    NORMAL_BOTS: [
        {
            id: 'normal-over-under-recovery',
            name: 'Over/Under Recovery',
            description: 'Test normal bot',
            badge: 'NEW',
            loadXml: () => Promise.resolve('<xml is_dbot="true"><block type="trade_definition"/></xml>'),
        },
    ],
}));

// Jest stubs XML files and has no @/xml alias, so each bot file resolves to its own name here:
// enough to check that every card opens the right file.
jest.mock(
    '@/xml/deltaprime/universal-risk-manager.xml',
    () => ({ __esModule: true, default: 'universal-risk-manager' }),
    {
        virtual: true,
    }
);
jest.mock(
    '@/xml/deltaprime/parity-streak-reversal.xml',
    () => ({ __esModule: true, default: 'parity-streak-reversal' }),
    {
        virtual: true,
    }
);
jest.mock('@/xml/deltaprime/over-two-recovery.xml', () => ({ __esModule: true, default: 'over-two-recovery' }), {
    virtual: true,
});
jest.mock('@/xml/deltaprime/over-two-tick-switch.xml', () => ({ __esModule: true, default: 'over-two-tick-switch' }), {
    virtual: true,
});
jest.mock('@/xml/deltaprime/over-under-pair.xml', () => ({ __esModule: true, default: 'over-under-pair' }), {
    virtual: true,
});
jest.mock(
    '@/xml/deltaprime/normal-over-under-recovery.xml',
    () => ({ __esModule: true, default: 'normal-over-under-recovery' }),
    { virtual: true }
);
jest.mock(
    '@/xml/deltaprime/normal-general-tick-skip.xml',
    () => ({ __esModule: true, default: 'normal-general-tick-skip' }),
    { virtual: true }
);
jest.mock(
    '@/xml/deltaprime/normal-even-odd-switcher.xml',
    () => ({ __esModule: true, default: 'normal-even-odd-switcher' }),
    { virtual: true }
);

const XML_DIR = path.resolve(__dirname, '../../../xml/deltaprime');
const XML_PATH = path.join(XML_DIR, 'universal-risk-manager.xml');

const parseXml = (file: string) => {
    const doc = new DOMParser().parseFromString(fs.readFileSync(path.join(XML_DIR, file), 'utf8'), 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    return doc;
};

const blockTypes = (doc: Document) => Array.from(doc.querySelectorAll('block')).map(b => b.getAttribute('type'));

// The gallery's own bots, by the file each one loads.
const STANDALONE_BOTS = [
    { id: 'parity-streak-reversal', contract: 'evenodd' },
    { id: 'over-two-recovery', contract: 'overunder' },
    { id: 'over-under-pair', contract: 'overunder' },
    { id: 'over-two-tick-switch', contract: 'overunder' },
];
// The Normal bots tab, which skips ticks between trades.
const NORMAL_BOT_FILES = [
    { id: 'normal-over-under-recovery', contract: 'overunder' },
    { id: 'normal-general-tick-skip', contract: 'evenodd' },
    { id: 'normal-even-odd-switcher', contract: 'evenodd' },
];

describe('Deltaprime Bots', () => {
    const workspace = { id: 'main' };

    beforeEach(() => {
        jest.clearAllMocks();
        (window as unknown as { Blockly: unknown }).Blockly = { derivWorkspace: workspace };
    });

    it('loads the tapped bot into the Bot Builder workspace and opens Bot Builder', async () => {
        mockLoad.mockResolvedValue(undefined);
        render(<DeltaprimeBots />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Load Universal Risk Manager' }));
        });

        await waitFor(() => expect(mockSetActiveTab).toHaveBeenCalledWith(1));
        expect(mockLoad).toHaveBeenCalledWith(
            expect.objectContaining({
                block_string: expect.stringContaining('trade_definition'),
                file_name: 'Universal Risk Manager',
                workspace,
                from: 'unsaved',
            })
        );
    });

    it('stays on the page and shows a message when the file cannot be loaded', async () => {
        mockLoad.mockResolvedValue({ error: 'XML file contains unsupported elements.' });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<DeltaprimeBots />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Load Universal Risk Manager' }));
        });

        expect(await screen.findByRole('alert')).toHaveTextContent('Could not open Universal Risk Manager.');
        expect(mockSetActiveTab).not.toHaveBeenCalled();
    });

    it('keeps every bot description to 30 characters or fewer', () => {
        const { DELTAPRIME_BOTS } = jest.requireActual('../bots');
        DELTAPRIME_BOTS.forEach(({ description }: { description: string }) => {
            expect(description.length).toBeLessThanOrEqual(30);
        });
    });

    it('ships a well-formed Universal Risk Manager XML with the expected blocks', () => {
        const xml = fs.readFileSync(XML_PATH, 'utf8');
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
        const types = Array.from(doc.querySelectorAll('block')).map(block => block.getAttribute('type'));
        expect(types).toEqual(expect.arrayContaining(['trade_definition', 'before_purchase', 'after_purchase']));
        expect(types.filter(type => type === 'purchase')).toHaveLength(4);
    });

    // Bot Builder offers a purchase block only the contracts of the bot's trade type (and, with a contract type set,
    // that one), and swaps any other for the first it offers when it opens the bot: Rise/Fall Equals bots buying
    // Rise would then buy Rise Equals only.
    it.each(fs.readdirSync(XML_DIR).filter(file => file.endsWith('.xml')))(
        '%s buys only contracts its trade type offers, so Bot Builder keeps what it buys',
        file => {
            const doc = parseXml(file);
            const trade_type = doc.querySelector('field[name="TRADETYPE_LIST"]')?.textContent ?? '';
            const contract_type = doc.querySelector('field[name="TYPE_LIST"]')?.textContent ?? '';
            const offered = getContractTypeOptions(contract_type, trade_type).map(([, value]: string[]) => value);
            const bought = Array.from(
                doc.querySelectorAll(
                    'block[type="purchase"] > field[name="PURCHASE_LIST"], block[type="purchase_pair"] > field[name^="PURCHASE_LIST"]'
                ),
                field => field.textContent
            );
            expect(bought.length).toBeGreaterThan(0);
            bought.forEach(contract => expect(offered).toContain(contract));
        }
    );

    it('ships the Universal Risk Manager buying Rise Equals twice, then Fall Equals twice', () => {
        const doc = parseXml('universal-risk-manager.xml');
        expect(doc.querySelector('field[name="TRADETYPE_LIST"]')?.textContent).toBe('callputequal');
        expect(doc.querySelector('field[name="TYPE_LIST"]')?.textContent).toBe('both');
        expect(
            Array.from(
                doc.querySelectorAll('block[type="purchase"]'),
                block =>
                    `${block.getAttribute('id')} ${block.querySelector(':scope > field[name="PURCHASE_LIST"]')?.textContent}`
            )
        ).toEqual(['buy_rise1 CALLE', 'buy_rise2 CALLE', 'buy_fall1 PUTE', 'buy_fall2 PUTE']);
    });

    it('lists the Universal Risk Manager first, then the standalone bots', () => {
        const { DELTAPRIME_BOTS } = jest.requireActual('../bots');
        expect(DELTAPRIME_BOTS.map(({ id }: { id: string }) => id)).toEqual([
            'universal-risk-manager',
            ...STANDALONE_BOTS.map(({ id }) => id),
        ]);
    });

    it('no longer ships the removed bots', () => {
        const { DELTAPRIME_BOTS, NORMAL_BOTS } = jest.requireActual('../bots');
        const names = [...DELTAPRIME_BOTS, ...NORMAL_BOTS].map(({ name }: { name: string }) => name);
        expect(names).not.toEqual(expect.arrayContaining(['Tick Momentum']));
        expect(names).not.toEqual(expect.arrayContaining(['Cold Digit Differs']));
        ['tick-momentum', 'cold-digit-differs'].forEach(id =>
            expect(fs.existsSync(path.join(XML_DIR, `${id}.xml`))).toBe(false)
        );
    });

    it('opens every listed bot from its own XML file', async () => {
        const { DELTAPRIME_BOTS } = jest.requireActual('../bots');
        for (const bot of DELTAPRIME_BOTS) {
            await expect(bot.loadXml()).resolves.toBe(bot.id);
            expect(fs.existsSync(path.join(XML_DIR, `${bot.id}.xml`))).toBe(true);
        }
    });

    it('opens every normal bot from its own XML file', async () => {
        const { NORMAL_BOTS } = jest.requireActual('../bots');
        expect(NORMAL_BOTS).toHaveLength(3);
        for (const bot of NORMAL_BOTS) {
            expect(bot.description.length).toBeLessThanOrEqual(30);
            await expect(bot.loadXml()).resolves.toBe(bot.id);
            expect(fs.existsSync(path.join(XML_DIR, `${bot.id}.xml`))).toBe(true);
        }
    });

    it.each(NORMAL_BOT_FILES.map(({ id }) => id))(
        '%s buys only after skipping as many ticks as the contract lasts',
        id => {
            const doc = parseXml(`${id}.xml`);
            const varName = (block: Element | null | undefined) =>
                block?.querySelector(':scope > field[name="VAR"]')?.textContent;

            // The contract length is the Duration (ticks) variable.
            const duration = doc.querySelector(
                'block[type="trade_definition_tradeoptions"] > value[name="DURATION"] > block'
            );
            expect(varName(duration)).toBe('Duration (ticks)');

            // Before Purchase counts ticks, and every purchase sits behind "Ticks Seen > Duration (ticks)".
            const stack = doc.querySelector('block[type="before_purchase"] > statement > block');
            expect(stack?.getAttribute('type')).toBe('math_change');
            expect(varName(stack)).toBe('Ticks Seen');
            const gate = stack?.querySelector(':scope > next > block[type="controls_if"]');
            const condition = gate?.querySelector(':scope > value[name="IF0"] > block[type="logic_compare"]');
            expect(condition?.querySelector(':scope > field[name="OP"]')?.textContent).toBe('GT');
            expect(varName(condition?.querySelector(':scope > value[name="A"] > block'))).toBe('Ticks Seen');
            expect(varName(condition?.querySelector(':scope > value[name="B"] > block'))).toBe('Duration (ticks)');
            const purchases = doc.querySelectorAll('block[type="before_purchase"] block[type="purchase"]');
            expect(purchases.length).toBeGreaterThan(0);
            purchases.forEach(purchase => expect(gate?.contains(purchase)).toBe(true));

            // The count restarts at -1 after each trade: the first pass is on the tick the bot already saw.
            const resets = Array.from(doc.querySelectorAll('block[type="variables_set"]')).filter(
                block =>
                    varName(block) === 'Ticks Seen' &&
                    block.querySelector(':scope > value > block[type="math_number"] > field')?.textContent === '-1'
            );
            expect(resets).toHaveLength(2); // once at start, once before Trade again
        }
    );

    it.each([...STANDALONE_BOTS, ...NORMAL_BOT_FILES])('ships a complete, well-formed $id bot', ({ id, contract }) => {
        const doc = parseXml(`${id}.xml`);
        const types = blockTypes(doc);
        expect(types).toEqual(
            expect.arrayContaining(['trade_definition', 'before_purchase', 'after_purchase', 'trade_again'])
        );
        // Buys with Purchase, or with "Purchase two at the same time".
        expect(types.some(type => type === 'purchase' || type === 'purchase_pair')).toBe(true);
        expect(types.filter(type => type === 'trade_definition')).toHaveLength(1);
        expect(
            doc.querySelector('block[type="trade_definition_tradetype"] field[name="TRADETYPE_LIST"]')?.textContent
        ).toBe(contract);

        // Every variable a block uses is declared, and every declared variable is used.
        const declared = Array.from(doc.querySelectorAll('variables > variable')).map(v => v.getAttribute('id'));
        const used = new Set(
            Array.from(doc.querySelectorAll('field[name="VAR"]')).map(field => field.getAttribute('id'))
        );
        expect(new Set(declared).size).toBe(declared.length);
        used.forEach(variable_id => expect(declared).toContain(variable_id));
        declared.forEach(variable_id => expect(used.has(variable_id)).toBe(true));

        // Block ids must be unique or Blockly drops the duplicates when it loads the file.
        const ids = Array.from(doc.querySelectorAll('block')).map(block => block.getAttribute('id'));
        expect(new Set(ids).size).toBe(ids.length);
    });
});

describe('Over/Under Pair bot', () => {
    // Reads a block that gives a value as text: a number, a variable, or one multiplied by another.
    const valueText = (block?: Element | null): string | undefined => {
        if (!block) return undefined;
        const field = (name: string) => block.querySelector(`:scope > field[name="${name}"]`)?.textContent;
        const input = (name: string) => valueText(block.querySelector(`:scope > value[name="${name}"] > *`));
        if (block.getAttribute('type') === 'math_arithmetic' && field('OP') === 'MULTIPLY') {
            return `${input('A')} × ${input('B')}`;
        }
        return field('NUM') ?? field('VAR') ?? undefined;
    };
    // Lists the blocks a statement runs, one after another, as text.
    const statementText = (statement?: Element | null) => {
        const steps: string[] = [];
        let block = statement?.querySelector(':scope > block');
        while (block) {
            const variable = block.querySelector(':scope > field[name="VAR"]')?.textContent;
            const value = (name: string) => valueText(block?.querySelector(`:scope > value[name="${name}"] > *`));
            const type = block.getAttribute('type');
            if (type === 'variables_set') steps.push(`${variable} = ${value('VALUE')}`);
            else if (type === 'math_change') steps.push(`${variable} += ${value('DELTA')}`);
            else steps.push(type ?? '');
            block = block.querySelector(':scope > next > block');
        }
        return steps;
    };

    it('buys Over 5 and Under 4 on the same tick, with each prediction from its own variable', () => {
        const doc = parseXml('over-under-pair.xml');
        const pair = doc.querySelector('block[type="before_purchase"] > statement > block[type="purchase_pair"]');
        expect(pair?.querySelector(':scope > field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITOVER');
        expect(pair?.querySelector(':scope > field[name="PURCHASE_LIST_2"]')?.textContent).toBe('DIGITUNDER');
        const predictionVar = (name: string) =>
            pair?.querySelector(`:scope > value[name="${name}"] > block[type="variables_get"] > field[name="VAR"]`)
                ?.textContent;
        expect(predictionVar('PREDICTION_1')).toBe('Over Prediction');
        expect(predictionVar('PREDICTION_2')).toBe('Under Prediction');
        // Both contracts are bought with the stake the martingale sets.
        expect(
            valueText(doc.querySelector('block[type="trade_definition_tradeoptions"] > value[name="AMOUNT"] > *'))
        ).toBe('Stake');

        // Settings at start: $1 per contract, Over 5, Under 4, martingale ×6.3 for up to 2 steps,
        // take profit 3, stop loss 10.
        expect(statementText(doc.querySelector('statement[name="INITIALIZATION"]'))).toEqual([
            'Initial Stake = 1',
            'Stake = Initial Stake',
            'Over Prediction = 5',
            'Under Prediction = 4',
            'Martingale Multiplier = 6.3',
            'Max Martingale Steps = 2',
            'Martingale Steps = 0',
            'Take Profit = 3',
            'Stop Loss = 10',
        ]);
        // Trades again only between the limits.
        const again = doc.querySelector('block[type="after_purchase"] block[type="trade_again"]');
        const limits = doc.querySelector(
            'block[type="after_purchase"] > statement > block[type="controls_if"] > value[name="IF0"] > block[type="logic_operation"]'
        );
        expect(limits).not.toBeNull();
        expect(
            again?.closest('statement[name="DO0"]')?.parentElement?.querySelector(':scope > value[name="IF0"] > block')
        ).toBe(limits);
    });

    it('multiplies the stake after a losing pair and goes back to the initial stake after a win', () => {
        const doc = parseXml('over-under-pair.xml');
        const betweenLimits = doc.querySelector(
            'block[type="after_purchase"] > statement > block[type="controls_if"] > statement[name="DO0"]'
        );
        expect(statementText(betweenLimits)).toEqual(['controls_if', 'controls_if', 'trade_again']);

        // First: the result of the pair sets the next stake.
        const result = betweenLimits?.querySelector(':scope > block[type="controls_if"]');
        expect(
            result?.querySelector(':scope > value[name="IF0"] > block[type="contract_check_result"] > field')
                ?.textContent
        ).toBe('win');
        expect(statementText(result?.querySelector(':scope > statement[name="DO0"]'))).toEqual([
            'notify',
            'Stake = Initial Stake',
            'Martingale Steps = 0',
        ]);
        expect(statementText(result?.querySelector(':scope > statement[name="ELSE"]'))).toEqual([
            'notify',
            'Stake = Stake × Martingale Multiplier',
            'Martingale Steps += 1',
        ]);

        // Then: past the last martingale step, back to the initial stake before trading again.
        const maxSteps = result?.querySelector(':scope > next > block[type="controls_if"]');
        const check = maxSteps?.querySelector(':scope > value[name="IF0"] > block[type="logic_compare"]');
        expect(check?.querySelector(':scope > field[name="OP"]')?.textContent).toBe('GT');
        expect(valueText(check?.querySelector(':scope > value[name="A"] > *'))).toBe('Martingale Steps');
        expect(valueText(check?.querySelector(':scope > value[name="B"] > *'))).toBe('Max Martingale Steps');
        expect(statementText(maxSteps?.querySelector(':scope > statement[name="DO0"]'))).toEqual([
            'Stake = Initial Stake',
            'Martingale Steps = 0',
        ]);
    });
});

describe('DeltaprimeBots sections', () => {
    beforeEach(() => window.sessionStorage.clear());

    it('shows the scalper bots first, with only the scalper and normal tabs', () => {
        render(<DeltaprimeBots />);
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Scalper bots', 'Normal bots']);
        expect(screen.getByRole('tab', { name: 'Scalper bots' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Universal Risk Manager')).toBeInTheDocument();
    });

    it('opens on the scalper bots when the removed Multi-Digit Matches tab was the last one used', () => {
        window.sessionStorage.setItem('deltaprime_bots_section', 'multi-match');
        render(<DeltaprimeBots />);
        expect(screen.getByRole('tab', { name: 'Scalper bots' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Universal Risk Manager')).toBeInTheDocument();
    });

    it('lists the normal bots on their own tab', () => {
        render(<DeltaprimeBots />);
        fireEvent.click(screen.getByRole('tab', { name: 'Normal bots' }));
        expect(screen.getByRole('tab', { name: 'Normal bots' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Over/Under Recovery')).toBeInTheDocument();
        expect(screen.queryByText('Universal Risk Manager')).not.toBeInTheDocument();
        expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'deltaprime-bots-panel-normal');
    });

    it('remembers the chosen tab when the page is opened again', () => {
        const { unmount } = render(<DeltaprimeBots />);
        fireEvent.click(screen.getByRole('tab', { name: 'Normal bots' }));
        unmount();
        render(<DeltaprimeBots />);
        expect(screen.getByRole('tab', { name: 'Normal bots' })).toHaveAttribute('aria-selected', 'true');
    });
});

// A small runner for the blocks Bot 2 and Bot 4 use, so their rules can be checked on made-up digit histories.
// `vars` holds the bot's variables by name; the Last Digit List block gives `digits` (oldest first). For After
// Purchase, `vars.__result` is how the trade ended ('win' or 'loss') and `vars.__profit` the total profit (0 if unset).
type TVars = Record<string, unknown>;
const field = (block: Element, name: string) =>
    block.querySelector(`:scope > field[name="${name}"]`)?.textContent ?? '';
const child = (block: Element, kind: 'value' | 'statement', name: string) =>
    block.querySelector(`:scope > ${kind}[name="${name}"] > block`) ??
    block.querySelector(`:scope > ${kind}[name="${name}"] > shadow`);

// eslint-disable-next-line prefer-const
let run: (start: Element | null | undefined, vars: TVars, digits: number[], notes?: string[]) => void;

const evaluate = (block: Element | null | undefined, vars: TVars, digits: number[]): unknown => {
    if (!block) throw new Error('missing block');
    const input = (name: string) => evaluate(child(block, 'value', name), vars, digits);
    switch (block.getAttribute('type')) {
        case 'math_number':
            return Number(field(block, 'NUM'));
        case 'text':
            return field(block, 'TEXT');
        case 'variables_get':
            return vars[field(block, 'VAR')];
        case 'lastDigitList':
            return digits;
        case 'procedures_callreturn': {
            const doc = vars.__doc as Document;
            const fn = doc.querySelector(`block[id="${block.querySelector(':scope > data')?.textContent}"]`)!;
            // eslint-disable-next-line @typescript-eslint/no-use-before-define
            run(child(fn, 'statement', 'STACK'), vars, digits, (vars.__notes as string[]) ?? []);
            return evaluate(child(fn, 'value', 'RETURN'), vars, digits);
        }
        case 'last_digit':
            return digits[digits.length - 1];
        case 'lists_length':
            return (input('VALUE') as number[]).length;
        case 'lists_getIndex': {
            const list = input('VALUE') as number[];
            const at = input('AT') as number;
            return field(block, 'WHERE') === 'FROM_END' ? list[list.length - at] : list[at - 1];
        }
        case 'lists_getSublist': {
            if (field(block, 'WHERE1') !== 'FROM_END' || field(block, 'WHERE2') !== 'LAST')
                throw new Error('unexpected lists_getSublist');
            const list = input('LIST') as number[];
            return list.slice(list.length - (input('AT1') as number));
        }
        case 'lists_split':
            if (field(block, 'MODE') !== 'JOIN') throw new Error('unexpected lists_split');
            return (input('INPUT') as number[]).join(String(input('DELIM')));
        case 'math_arithmetic': {
            const [a, b] = [input('A') as number, input('B') as number];
            return { ADD: a + b, MINUS: a - b, MULTIPLY: a * b }[field(block, 'OP')];
        }
        case 'math_single':
            if (field(block, 'OP') !== 'NEG') throw new Error(`unexpected math_single ${field(block, 'OP')}`);
            return -(input('NUM') as number);
        case 'total_profit':
            return Number(vars.__profit ?? 0);
        case 'contract_check_result':
            return vars.__result === field(block, 'CHECK_RESULT');
        case 'logic_operation':
            return field(block, 'OP') === 'AND' ? input('A') && input('B') : input('A') || input('B');
        case 'logic_compare': {
            const [a, b] = [input('A') as number, input('B') as number];
            return { LTE: a <= b, LT: a < b, GT: a > b, GTE: a >= b, EQ: a === b }[field(block, 'OP')];
        }
        default:
            throw new Error(`unexpected block ${block.getAttribute('type')}`);
    }
};

// Runs a stack of statement blocks, starting at `block` and following each block's next.
run = (start, vars, digits, notes = []) => {
    for (let block = start; block; block = block.querySelector(':scope > next > block')) {
        const value = (name: string) => evaluate(child(block!, 'value', name), vars, digits);
        switch (block.getAttribute('type')) {
            case 'variables_set':
                vars[field(block, 'VAR')] = value('VALUE');
                break;
            case 'math_change':
                vars[field(block, 'VAR')] =
                    (vars[field(block, 'VAR')] as number) +
                    Number(block.querySelector(':scope > value[name="DELTA"] field[name="NUM"]')?.textContent);
                break;
            case 'controls_for': {
                const [from, to, by] = [value('FROM'), value('TO'), value('BY')] as number[];
                for (let i = from; i <= to; i += by) {
                    vars[field(block, 'VAR')] = i;
                    run(child(block, 'statement', 'DO'), vars, digits, notes);
                }
                break;
            }
            case 'controls_if': {
                // The first true "if" or "else if" runs its blocks; when none is true, "else" runs.
                let branch = 0;
                while (child(block, 'value', `IF${branch}`) && !value(`IF${branch}`)) branch += 1;
                const taken = child(block, 'value', `IF${branch}`) ? `DO${branch}` : 'ELSE';
                run(child(block, 'statement', taken), vars, digits, notes);
                break;
            }
            case 'text_join': {
                const parts: string[] = [];
                for (
                    let part = child(block, 'statement', 'STACK');
                    part;
                    part = part.querySelector(':scope > next > block')
                ) {
                    const text_block = child(part, 'value', 'TEXT');
                    parts.push(
                        text_block
                            ? String(evaluate(text_block, vars, digits))
                            : (part.querySelector(':scope > value[name="TEXT"] field[name="TEXT"]')?.textContent ?? '')
                    );
                }
                vars[field(block, 'VARIABLE')] = parts.join(' '); // as Bot Builder joins them
                break;
            }
            case 'notify':
                notes.push(String(value('MESSAGE')));
                break;
            case 'purchase':
                notes.push(`buy ${field(block, 'PURCHASE_LIST')}`);
                break;
            case 'text_print':
                notes.push(String(value('TEXT')));
                break;
            case 'trade_again':
                notes.push('trade again');
                break;
            default:
                throw new Error(`unexpected statement ${block.getAttribute('type')}`);
        }
    }
};

const initialValue = (d: Document, name: string) =>
    Array.from(d.querySelectorAll('statement[name="INITIALIZATION"] block[type="variables_set"]'))
        .find(block => field(block, 'VAR') === name)
        ?.querySelector(':scope > value[name="VALUE"] field[name="NUM"]')?.textContent;

describe.each([['Bot 2', 'over-two-recovery.xml']])('%s (Over 2 with Over 4 recovery)', (_name, file) => {
    // Plays the bot as the engine runs it: Initialization once, then Before Purchase once per new tick while it
    // waits. After a trade ends, After Purchase runs and Trade again starts the next run, whose first Before
    // Purchase pass comes at once, on the tick the trade ended on: the engine finishes a trade only once that tick
    // is in the bot's tick list (OpenContract.js, finishOnExitTick). Total profit stays 0, inside Take Profit and
    // Stop Loss. `history` is the digits so far, oldest first; `settings` changes numbers in Initialization, as a
    // user would before running the bot.
    const play = (history: number[] = [], settings: Record<string, number> = {}) => {
        const d = parseXml(file);
        Object.entries(settings).forEach(([name, n]) => {
            const number = Array.from(
                d.querySelectorAll('statement[name="INITIALIZATION"] block[type="variables_set"]')
            )
                .find(block => field(block, 'VAR') === name)
                ?.querySelector(':scope > value[name="VALUE"] > block[type="math_number"] > field[name="NUM"]');
            if (!number) throw new Error(`no number to set for ${name}`);
            number.textContent = String(n);
        });
        const stack = (name: string) => d.querySelector(`statement[name="${name}"] > block`);
        const vars: TVars = {};
        // The messages the bot shows in the journal (Notify), in order.
        const journal: string[] = [];
        run(stack('INITIALIZATION'), vars, []);
        // One Before Purchase pass on the digits so far: what it buys (the Over digit and the stake), or false.
        const pass = () => {
            const notes: string[] = [];
            run(stack('BEFOREPURCHASE_STACK'), vars, history, notes);
            journal.push(...notes.filter(note => !note.startsWith('buy ')));
            return notes.includes('buy DIGITOVER') && { over: vars.Prediction, stake: vars.Stake };
        };
        // A new tick with this digit.
        const tick = (digit: number) => {
            history.push(digit);
            return pass();
        };
        // The trade ends on a tick with this digit; returns the first pass of the next run.
        const ends = (result: 'win' | 'loss', digit: number) => {
            history.push(digit);
            const notes: string[] = [];
            vars.__result = result;
            run(stack('AFTERPURCHASE_STACK'), vars, [], notes);
            expect(notes).toContain('trade again');
            journal.push(...notes.filter(note => note !== 'trade again'));
            return pass();
        };
        return { pass, tick, ends, vars, journal };
    };

    // Over 2 at 1 after the digits 7 1 2, lost on a 0; the Over 4 at 2 that follows at once, lost on `digit`.
    const lostRecovery = (digit: number) => {
        const bot = play([7, 1]);
        expect(bot.tick(2)).toEqual({ over: 2, stake: 1 });
        expect(bot.ends('loss', 0)).toEqual({ over: 4, stake: 2 });
        expect(bot.ends('loss', digit)).toBe(false);
        return bot;
    };

    it('trades Over 2, with Over 4 to recover a loss', () => {
        const d = parseXml(file);
        expect(initialValue(d, 'Entry Prediction')).toBe('2');
        expect(initialValue(d, 'Recovery Prediction')).toBe('4');
        expect(d.querySelector('field[name="TYPE_LIST"]')?.textContent).toBe('DIGITOVER');
    });

    it('waits for as many digits as each barrier: 2 to enter the Over 2, 4 for the waited Over 4', () => {
        // The Over 4's four are the two digits it lost on and the next two ticks.
        expect(play().vars).toMatchObject({
            'Entry Wait Digits': 2,
            'Recovery Wait Digits': 4,
            'Recovery Pause Ticks': 2,
        });
    });

    it('enters only after the last two digits were both 2 or below', () => {
        expect(play([5, 2]).pass()).toBe(false); // only one
        expect(play([1, 3]).pass()).toBe(false); // the latest is above
        expect(play([2, 9]).pass()).toBe(false);
        expect(play([3, 4]).pass()).toBe(false);
        expect(play([7, 1, 2]).pass()).toEqual({ over: 2, stake: 1 });
        expect(play([2, 0]).pass()).toEqual({ over: 2, stake: 1 });
        expect(play([0, 0, 1]).pass()).toEqual({ over: 2, stake: 1 });
    });

    it('buys the recovery at once after a lost Over 2, at double the stake', () => {
        const bot = play([7, 1]);
        expect(bot.tick(2)).toEqual({ over: 2, stake: 1 });
        expect(bot.ends('loss', 2)).toEqual({ over: 4, stake: 2 }); // on the tick it lost on
    });

    it('after a lost Over 4, pauses for the next two ticks and buys on the fifth when they are 4 or below too', () => {
        // A live run: 8 4 2 0, then the Over 2 lost on a 1 and the Over 4 on a 1. The last four digits (2 0 1 1)
        // were all low already, but it waits for the next two ticks: with the two it lost on, they make the four,
        // and the waited Over 4 goes in on the fifth tick.
        const bot = play([8, 4, 2, 0]);
        expect(bot.pass()).toEqual({ over: 2, stake: 1 });
        expect(bot.ends('loss', 1)).toEqual({ over: 4, stake: 2 });
        expect(bot.ends('loss', 1)).toBe(false);
        expect(bot.tick(4)).toBe(false); // one tick; 4 itself counts as low
        expect(bot.tick(4)).toEqual({ over: 4, stake: 4 }); // 1 1 4 4, at the stake it paused with
    });

    it('shows the pause, and the digits it bought on, in the journal', () => {
        const bot = play([8, 4, 2, 0]);
        bot.pass();
        bot.ends('loss', 1);
        bot.ends('loss', 3);
        expect(bot.journal).toEqual([
            'Losing trade!',
            'Losing trade!',
            'Paused - Over 4 at stake 4 waits until the last 4 digits are all at or below 4',
        ]);
        expect(bot.tick(0)).toBe(false);
        expect(bot.tick(4)).toEqual({ over: 4, stake: 4 });
        expect(bot.journal.slice(3)).toEqual(['Last 4 digits 1 3 0 4 all at or below 4 - buying Over 4 at stake 4']);
    });

    it('keeps pausing while a digit above 4 is among the last four', () => {
        const bot = lostRecovery(3);
        expect(bot.tick(4)).toBe(false);
        expect(bot.tick(7)).toBe(false); // the next two ticks weren't both low
        expect(bot.tick(3)).toBe(false);
        expect(bot.tick(2)).toBe(false);
        expect(bot.tick(0)).toBe(false); // 7 3 2 0
        expect(bot.tick(4)).toEqual({ over: 4, stake: 4 }); // 3 2 0 4: four in a row
        expect(bot.journal.filter(note => note.startsWith('Last '))).toHaveLength(1); // a note only when it buys
    });

    it('waits for as many digits as the recovery barrier the user sets', () => {
        // Over 5: the two digits it lost on and the next three ticks, all 5 or below; it buys on the sixth tick.
        const five = play([7, 1], { 'Recovery Prediction': 5 });
        expect(five.vars).toMatchObject({ 'Recovery Wait Digits': 5, 'Recovery Pause Ticks': 3 });
        expect(five.tick(2)).toEqual({ over: 2, stake: 1 });
        expect(five.ends('loss', 0)).toEqual({ over: 5, stake: 2 });
        expect(five.ends('loss', 5)).toBe(false);
        expect(five.tick(3)).toBe(false);
        expect(five.tick(5)).toBe(false);
        expect(five.tick(1)).toEqual({ over: 5, stake: 4 }); // 0 5 3 5 1

        // Over 3: the two it lost on and the next tick; above 3 it keeps waiting for three in a row.
        const three = play([7, 1], { 'Recovery Prediction': 3 });
        expect(three.tick(2)).toEqual({ over: 2, stake: 1 });
        expect(three.ends('loss', 0)).toEqual({ over: 3, stake: 2 });
        expect(three.ends('loss', 3)).toBe(false);
        expect(three.tick(4)).toBe(false);
        expect(three.tick(1)).toBe(false); // 3 4 1
        expect(three.tick(2)).toBe(false); // 4 1 2
        expect(three.tick(0)).toEqual({ over: 3, stake: 4 }); // 1 2 0
        const quick = play([7, 1], { 'Recovery Prediction': 3 });
        quick.tick(2);
        quick.ends('loss', 0);
        quick.ends('loss', 3);
        expect(quick.tick(2)).toEqual({ over: 3, stake: 4 }); // 0 3 2, on the fourth tick
    });

    it('enters after as many low digits as the entry barrier the user sets', () => {
        expect(play([7, 3, 1], { 'Entry Prediction': 3 }).pass()).toBe(false); // two
        expect(play([2, 4, 1, 0], { 'Entry Prediction': 3 }).pass()).toBe(false); // the 4
        expect(play([5, 3, 1, 0], { 'Entry Prediction': 3 }).pass()).toEqual({ over: 3, stake: 1 });
        expect(play([9, 1], { 'Entry Prediction': 1 }).pass()).toEqual({ over: 1, stake: 1 });
    });

    it('goes back to Over 2 at the first stake after a win', () => {
        const bot = lostRecovery(3);
        expect(bot.tick(1)).toBe(false);
        expect(bot.tick(2)).toEqual({ over: 4, stake: 4 });
        expect(bot.ends('win', 8)).toBe(false); // back to the entry: two digits at 2 or below
        expect(bot.tick(3)).toBe(false);
        expect(bot.tick(1)).toBe(false);
        expect(bot.tick(2)).toEqual({ over: 2, stake: 1 });
    });

    it('starts over at the first stake when the waited Over 4 loses too, instead of doubling again', () => {
        expect(initialValue(parseXml(file), 'Max Recovery Steps')).toBe('2');
        const bot = lostRecovery(3);
        expect(bot.tick(3)).toBe(false);
        expect(bot.tick(4)).toEqual({ over: 4, stake: 4 });
        expect(bot.ends('loss', 0)).toBe(false); // no Over 4 at 8: back to the entry
        expect(bot.tick(1)).toEqual({ over: 2, stake: 1 });
        expect(bot.journal.filter(note => note.startsWith('Paused'))).toHaveLength(1); // not paused again
    });

    it('pauses again after the next lost Over 4', () => {
        const bot = lostRecovery(3);
        expect(bot.tick(3)).toBe(false);
        expect(bot.tick(4)).toEqual({ over: 4, stake: 4 });
        expect(bot.ends('win', 9)).toBe(false);
        expect(bot.tick(2)).toBe(false);
        expect(bot.tick(1)).toEqual({ over: 2, stake: 1 });
        expect(bot.ends('loss', 0)).toEqual({ over: 4, stake: 2 });
        expect(bot.ends('loss', 4)).toBe(false); // 2 1 0 4: all low, but it pauses again
        expect(bot.tick(0)).toBe(false);
        expect(bot.tick(3)).toEqual({ over: 4, stake: 4 });
    });
});

describe('Bot 4', () => {
    const doc = parseXml('over-two-tick-switch.xml');
    const choose_fn = doc.querySelector('block[id="o2t_choose_ticks"]')!;
    const before = doc.querySelector('block[type="before_purchase"] > statement[name="BEFOREPURCHASE_STACK"] > block');

    // 1000 older digits that must be ignored (all 5: neither low nor useful), then the ones that count.
    const history = (last: number[]) => [...Array(1000).fill(5), ...last];
    const botVars = (vars: TVars = {}): TVars => ({
        __doc: doc,
        'Entry Prediction': 2,
        Prediction: 2,
        'Recovery Steps': 0,
        'Max Low Run': 4,
        Paused: 0,
        ...vars,
    });
    // Runs Before Purchase once on a digit history; returns what it bought and noted.
    const beforePurchase = (digits: number[], vars: TVars = botVars()) => {
        const notes: string[] = [];
        vars.__notes = notes;
        run(before, vars, digits, notes);
        return notes;
    };
    // Runs Choose Ticks on a digit history; returns the tick count, the variables and the journal note.
    const chooseTicks = (digits: number[], vars: TVars = botVars()) => {
        const notes: string[] = [];
        run(child(choose_fn, 'statement', 'STACK'), vars, digits, notes);
        return { ticks: evaluate(child(choose_fn, 'value', 'RETURN'), vars, digits), vars, notes };
    };

    it('trades Over 2 with Over 4 recovery, pausing on runs of 4 low digits', () => {
        expect(initialValue(doc, 'Entry Prediction')).toBe('2');
        expect(initialValue(doc, 'Recovery Prediction')).toBe('4');
        expect(initialValue(doc, 'Max Low Run')).toBe('4');
        expect(initialValue(doc, 'Paused')).toBe('0');
        expect(doc.querySelector('field[name="TYPE_LIST"]')?.textContent).toBe('DIGITOVER');
    });

    describe('Before Purchase', () => {
        it('enters only after the last two digits were both 2 or below', () => {
            expect(beforePurchase(history([7, 1, 2]))).toEqual(['buy DIGITOVER']);
            expect(beforePurchase(history([2, 0]))).toEqual(['buy DIGITOVER']);
            expect(beforePurchase(history([5, 2]))).toEqual([]);
            expect(beforePurchase(history([1, 3]))).toEqual([]);
        });

        it('makes the recovery wait for a digit above 2', () => {
            const recovering = () => botVars({ 'Recovery Steps': 1, Prediction: 4 });
            expect(beforePurchase(history([7, 1]), recovering())).toEqual([]);
            expect(beforePurchase(history([1, 1]), recovering())).toEqual([]); // not the normal entry either
            expect(beforePurchase(history([1, 3]), recovering())).toEqual(['buy DIGITOVER']);
            expect(beforePurchase(history([0, 9]), recovering())).toEqual(['buy DIGITOVER']);
        });

        it('does not trade while the last 20 ticks hold a run of 4 or more low digits, and says so once', () => {
            const vars = botVars();
            const run4 = history([0, 1, 2, 0, 7, 8, 1, 2]); // a run of 4, then the normal entry
            expect(beforePurchase(run4, vars)).toEqual([
                'Run of 4 digits at 2 or below in the last 20 ticks: waiting for it to pass before trading.',
            ]);
            expect(vars.Paused).toBe(1);
            expect(beforePurchase(run4, vars)).toEqual([]); // noted only once
            // A recovery waits too.
            expect(beforePurchase(history([0, 0, 0, 0, 0, 9]), botVars({ 'Recovery Steps': 1 }))).toEqual([
                'Run of 5 digits at 2 or below in the last 20 ticks: waiting for it to pass before trading.',
            ]);
            // A run of 3 doesn't stop it.
            expect(beforePurchase(history([0, 1, 2, 7, 8, 1, 2]))).toEqual(['buy DIGITOVER']);
        });

        it('trades again once the run has left the last 20 ticks', () => {
            const vars = botVars();
            const ticks = [0, 0, 0, 0, ...Array(14).fill(7)]; // + 2 more ticks = 20, the whole run in view
            // All four low digits are in the last 20: no trade.
            expect(beforePurchase(history([...ticks, 1, 2]), vars)).toEqual([
                'Run of 4 digits at 2 or below in the last 20 ticks: waiting for it to pass before trading.',
            ]);
            expect(vars.Paused).toBe(1);
            expect(beforePurchase(history([...ticks, 7, 1, 2]), vars)).toEqual(['buy DIGITOVER']); // one has left: a run of 3
            expect(vars.Paused).toBe(0);
        });
    });

    describe('tick choice', () => {
        it('sets the contract length from Choose Ticks, worked out again before every trade', () => {
            expect(field(choose_fn, 'NAME')).toBe('Choose Ticks');
            const duration = doc.querySelector(
                'block[type="trade_definition_tradeoptions"] > value[name="DURATION"] > block'
            );
            expect(duration?.getAttribute('type')).toBe('procedures_callreturn');
            expect(duration?.querySelector(':scope > mutation')?.getAttribute('name')).toBe('Choose Ticks');
            expect(duration?.querySelector(':scope > data')?.textContent).toBe(choose_fn.getAttribute('id'));
            expect(
                doc.querySelector('block[type="trade_definition_tradeoptions"] field[name="DURATIONTYPE_LIST"]')
                    ?.textContent
            ).toBe('t');
        });

        it('uses 1 tick when Over 2 won more often on the very next tick', () => {
            const last20 = Array.from({ length: 20 }, (_, i) => (i % 2 ? 7 : 0));
            const { ticks, vars, notes } = chooseTicks(history(last20));
            expect(ticks).toBe(1);
            expect(vars['Wins 1 Tick']).toBeGreaterThan(vars['Wins 2 Ticks'] as number);
            expect(notes).toEqual([
                `Over 2 in the last 20 ticks: 1 tick won ${vars['Wins 1 Tick']} times, 2 ticks won ${vars['Wins 2 Ticks']} times. Next trade: 1 tick(s).`,
            ]);
        });

        it('uses 2 ticks when Over 2 won more often two ticks later', () => {
            const last20 = Array.from({ length: 20 }, (_, i) => [0, 0, 8, 8][i % 4]);
            const { ticks, vars } = chooseTicks(history(last20));
            expect(vars['Wins 2 Ticks']).toBeGreaterThan(vars['Wins 1 Tick'] as number);
            expect(ticks).toBe(2);
        });

        it('uses 1 tick on a tie, and looks only at the last 20 ticks', () => {
            expect(chooseTicks(history(Array(20).fill(5))).ticks).toBe(1);
            expect(chooseTicks(history(Array(20).fill(0))).ticks).toBe(1);
            const last20 = Array.from({ length: 20 }, (_, i) => [0, 0, 8, 8][i % 4]);
            const older = Array.from({ length: 500 }, (_, i) => (i % 2 ? 7 : 0)); // would favour 1 tick
            expect(chooseTicks([...older, ...last20]).ticks).toBe(2);
        });

        it('after a loss, scores the recovery as it trades: Over 4, bought after a digit above 2', () => {
            // 3, 8, 1, 1 repeated. As a normal Over 2 trade (after a low digit) 2 ticks did better; as the Over 4
            // recovery (after a high digit) 1 tick did, so the two choose differently on the same ticks.
            const last20 = Array.from({ length: 20 }, (_, i) => [3, 8, 1, 1][i % 4]);
            const normal = chooseTicks(history(last20));
            expect(normal.ticks).toBe(2);
            const recovery = chooseTicks(history(last20), botVars({ 'Recovery Steps': 1, Prediction: 4 }));
            expect(recovery.ticks).toBe(1);
            expect(recovery.vars['Wins 1 Tick']).toBeGreaterThan(recovery.vars['Wins 2 Ticks'] as number);
            expect(recovery.notes[0]).toMatch(/^Over 4 in the last 20 ticks: /);
        });
    });
});
