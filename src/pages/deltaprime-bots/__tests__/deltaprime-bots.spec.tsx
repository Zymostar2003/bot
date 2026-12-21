import fs from 'fs';
import path from 'path';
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
            fireEvent.click(screen.getByRole('button', { name: /Universal Risk Manager/ }));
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
            fireEvent.click(screen.getByRole('button', { name: /Universal Risk Manager/ }));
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

describe('Over 2 Recovery bot', () => {
    const doc = () => parseXml('over-two-recovery.xml');
    const initialValue = (d: Document, name: string) =>
        Array.from(d.querySelectorAll('statement[name="INITIALIZATION"] block[type="variables_set"]'))
            .find(block => block.querySelector(':scope > field[name="VAR"]')?.textContent === name)
            ?.querySelector(':scope > value[name="VALUE"] field[name="NUM"]')?.textContent;

    // Works out a condition block for the given variables and last digits (oldest first).
    const evaluate = (block: Element | null | undefined, vars: Record<string, number>, digits: number[]): unknown => {
        if (!block) throw new Error('missing block');
        const field = (name: string) => block.querySelector(`:scope > field[name="${name}"]`)?.textContent ?? '';
        const input = (name: string) =>
            evaluate(block.querySelector(`:scope > value[name="${name}"] > block`), vars, digits);
        switch (block.getAttribute('type')) {
            case 'math_number':
                return Number(field('NUM'));
            case 'variables_get':
                return field('VAR') === 'Digits' ? digits : vars[field('VAR')];
            case 'last_digit':
                return digits[digits.length - 1];
            case 'lists_getIndex': {
                expect(field('WHERE')).toBe('FROM_END');
                const list = input('VALUE') as number[];
                return list[list.length - (input('AT') as number)];
            }
            case 'logic_operation':
                return field('OP') === 'AND' ? input('A') && input('B') : input('A') || input('B');
            case 'logic_compare': {
                const [a, b] = [input('A') as number, input('B') as number];
                return { LTE: a <= b, LT: a < b, GT: a > b, GTE: a >= b, EQ: a === b }[field('OP')];
            }
            default:
                throw new Error(`unexpected block ${block.getAttribute('type')}`);
        }
    };

    // Whether Before Purchase buys, and on which branch.
    const buys = (digits: number[], steps = 0) => {
        const d = doc();
        const vars = { 'Entry Prediction': 2, 'Recovery Steps': steps };
        const if_block = d.querySelector('statement[name="BEFOREPURCHASE_STACK"] block[type="controls_if"]');
        const branch = (n: number) =>
            evaluate(if_block?.querySelector(`:scope > value[name="IF${n}"] > block`), vars, digits);
        if (branch(0)) return 'recovery';
        if (branch(1)) return 'entry';
        return false;
    };

    it('trades Over 2, with Over 4 to recover a loss', () => {
        const d = doc();
        expect(initialValue(d, 'Entry Prediction')).toBe('2');
        expect(initialValue(d, 'Recovery Prediction')).toBe('4');
        expect(d.querySelector('field[name="TYPE_LIST"]')?.textContent).toBe('DIGITOVER');
    });

    it('enters only after the last two digits were both 2 or below', () => {
        expect(buys([7, 1, 2])).toBe('entry');
        expect(buys([2, 0])).toBe('entry');
        expect(buys([0, 0, 1])).toBe('entry');
        expect(buys([5, 2])).toBe(false); // only one
        expect(buys([1, 3])).toBe(false); // the latest is above
        expect(buys([2, 9])).toBe(false);
        expect(buys([3, 4])).toBe(false);
    });

    it('buys the recovery at once, without waiting', () => {
        expect(buys([8, 9], 1)).toBe('recovery');
    });
});
