import { getRequiredBlockType, hasAllRequiredBlocks } from '../workspace';

jest.mock('../../scratch/utils/multiplier-utils', () => ({ isMultipliersAvailable: () => true }));

const setBlocks = types => {
    window.Blockly = { derivWorkspace: { getAllBlocks: () => types.map(type => ({ type })) } };
};

describe('required blocks', () => {
    const base = ['trade_definition', 'trade_definition_tradeoptions', 'before_purchase'];

    it('counts "Purchase two at the same time" as the Purchase block', () => {
        expect(getRequiredBlockType('purchase_pair')).toBe('purchase');
        expect(getRequiredBlockType('purchase')).toBe('purchase');
        expect(getRequiredBlockType('sell_at_market')).toBe('sell_at_market');
    });

    it('accepts a bot that buys with either Purchase block', () => {
        setBlocks([...base, 'purchase']);
        expect(hasAllRequiredBlocks()).toBe(true);

        setBlocks([...base, 'purchase_pair']);
        expect(hasAllRequiredBlocks()).toBe(true);
    });

    it('still asks for a Purchase block when there is none', () => {
        setBlocks(base);
        expect(hasAllRequiredBlocks()).toBe(false);
    });
});
