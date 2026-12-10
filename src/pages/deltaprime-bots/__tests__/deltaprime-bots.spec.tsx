import React from 'react';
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
}));

const XML_PATH = path.resolve(__dirname, '../../../xml/deltaprime/universal-risk-manager.xml');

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
});
