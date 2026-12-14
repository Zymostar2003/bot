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

jest.mock('../multi-match-panel', () => ({
    __esModule: true,
    default: () => <div data-testid='multi-match-panel' />,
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
jest.mock('@/xml/deltaprime/over-one-recovery.xml', () => ({ __esModule: true, default: 'over-one-recovery' }), {
    virtual: true,
});
jest.mock('@/xml/deltaprime/tick-momentum.xml', () => ({ __esModule: true, default: 'tick-momentum' }), {
    virtual: true,
});
jest.mock('@/xml/deltaprime/cold-digit-differs.xml', () => ({ __esModule: true, default: 'cold-digit-differs' }), {
    virtual: true,
});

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
    { id: 'over-one-recovery', contract: 'overunder' },
    { id: 'tick-momentum', contract: 'callput' },
    { id: 'cold-digit-differs', contract: 'matchesdiffers' },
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

    it('lists the Universal Risk Manager first, then the four standalone bots', () => {
        const { DELTAPRIME_BOTS } = jest.requireActual('../bots');
        expect(DELTAPRIME_BOTS.map(({ id }: { id: string }) => id)).toEqual([
            'universal-risk-manager',
            ...STANDALONE_BOTS.map(({ id }) => id),
        ]);
    });

    it('opens every listed bot from its own XML file', async () => {
        const { DELTAPRIME_BOTS } = jest.requireActual('../bots');
        for (const bot of DELTAPRIME_BOTS) {
            await expect(bot.loadXml()).resolves.toBe(bot.id);
            expect(fs.existsSync(path.join(XML_DIR, `${bot.id}.xml`))).toBe(true);
        }
    });

    it.each(STANDALONE_BOTS)('ships a complete, well-formed $id bot', ({ id, contract }) => {
        const doc = parseXml(`${id}.xml`);
        const types = blockTypes(doc);
        expect(types).toEqual(
            expect.arrayContaining(['trade_definition', 'before_purchase', 'after_purchase', 'purchase', 'trade_again'])
        );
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

describe('DeltaprimeBots sections', () => {
    beforeEach(() => window.sessionStorage.clear());

    it('shows the scalper bots first and the Multi-Digit Matches bot on its own tab', () => {
        render(<DeltaprimeBots />);
        expect(screen.getByRole('tab', { name: 'Scalper bots' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Universal Risk Manager')).toBeInTheDocument();
        expect(screen.queryByTestId('multi-match-panel')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: 'Multi-Digit Matches' }));
        expect(screen.getByTestId('multi-match-panel')).toBeInTheDocument();
        expect(screen.queryByText('Universal Risk Manager')).not.toBeInTheDocument();
    });

    it('remembers the chosen tab when the page is opened again', () => {
        const { unmount } = render(<DeltaprimeBots />);
        fireEvent.click(screen.getByRole('tab', { name: 'Multi-Digit Matches' }));
        unmount();
        render(<DeltaprimeBots />);
        expect(screen.getByRole('tab', { name: 'Multi-Digit Matches' })).toHaveAttribute('aria-selected', 'true');
    });
});
