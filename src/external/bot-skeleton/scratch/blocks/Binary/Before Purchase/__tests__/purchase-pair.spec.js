// The "Purchase … and … at the same time" block: the code it gives the bot, its two contract types and when it shows
// the predictions. Blockly itself is replaced by the few parts the block uses.

jest.mock('../../../../utils', () => ({
    excludeOptionFromContextMenu: jest.fn(),
    modifyContextMenu: jest.fn(),
}));

const value_code = {};

window.Blockly = {
    Blocks: {},
    Colours: { Special1: { colour: '#fff', colourSecondary: '#eee', colourTertiary: '#ddd' } },
    Categories: { Before_Purchase: 'before_purchase' },
    Events: { BLOCK_CREATE: 'create', BLOCK_CHANGE: 'change', BLOCK_DRAG: 'drag' },
    derivWorkspace: { isFlyoutVisible: false },
    JavaScript: {
        javascriptGenerator: {
            forBlock: {},
            ORDER_ATOMIC: 0,
            valueToCode: (block, name) => value_code[name] ?? '',
        },
    },
};

require('../purchase_pair');

const definition = window.Blockly.Blocks.purchase_pair;
const generate = window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_pair;

const makeField = value => ({
    value,
    menuGenerator_: [['', '']],
    getValue() {
        return this.value;
    },
    updateOptions(options, { default_value }) {
        this.menuGenerator_ = options;
        this.value = default_value;
    },
});

const makeInput = () => ({
    visible: true,
    isVisible() {
        return this.visible;
    },
    setVisible(visible) {
        this.visible = visible;
        return [];
    },
});

// A purchase_pair block in a workspace whose Trade parameters are set to `trade_type`.
const makeBlock = ({ trade_type, first = '', second = '' }) => {
    const fields = { PURCHASE_LIST: makeField(first), PURCHASE_LIST_2: makeField(second) };
    const inputs = { PREDICTION_1: makeInput(), PREDICTION_2: makeInput() };
    const trade_definition = {
        getChildByType: type =>
            type === 'trade_definition_tradetype'
                ? { getFieldValue: () => trade_type }
                : { getFieldValue: () => 'both' },
    };
    return {
        ...definition,
        id: 'pair',
        rendered: true,
        render: jest.fn(),
        fields,
        inputs,
        getField: name => fields[name],
        getFieldValue: name => fields[name].getValue(),
        getInput: name => inputs[name],
        workspace: { getTradeDefinitionBlock: () => trade_definition, isDragging: () => false },
    };
};

describe('purchase_pair block', () => {
    afterEach(() => {
        Object.keys(value_code).forEach(name => delete value_code[name]);
    });

    it('buys both contract types with their own predictions', () => {
        value_code.PREDICTION_1 = '5';
        value_code.PREDICTION_2 = '4';
        const block = makeBlock({ trade_type: 'overunder', first: 'DIGITOVER', second: 'DIGITUNDER' });

        expect(generate(block)).toBe("Bot.purchasePair('DIGITOVER', 5, 'DIGITUNDER', 4);\n");
    });

    it('leaves out a prediction that is not given, so the one in Trade options is used', () => {
        value_code.PREDICTION_2 = '4';
        const block = makeBlock({ trade_type: 'overunder', first: 'DIGITOVER', second: 'DIGITUNDER' });

        expect(generate(block)).toBe("Bot.purchasePair('DIGITOVER', undefined, 'DIGITUNDER', 4);\n");
    });

    it("offers the trade type's two contract types, the first on one side and the second on the other", () => {
        const block = makeBlock({ trade_type: 'overunder' });

        block.populatePurchaseLists({ group: 'g' });

        expect(block.fields.PURCHASE_LIST.menuGenerator_.map(([, value]) => value)).toEqual([
            'DIGITOVER',
            'DIGITUNDER',
        ]);
        expect(block.getFieldValue('PURCHASE_LIST')).toBe('DIGITOVER');
        expect(block.getFieldValue('PURCHASE_LIST_2')).toBe('DIGITUNDER');
    });

    it('keeps the contract types already chosen, even the same one twice', () => {
        const block = makeBlock({ trade_type: 'overunder', first: 'DIGITUNDER', second: 'DIGITUNDER' });

        block.populatePurchaseLists({ group: 'g' });

        expect(block.getFieldValue('PURCHASE_LIST')).toBe('DIGITUNDER');
        expect(block.getFieldValue('PURCHASE_LIST_2')).toBe('DIGITUNDER');
    });

    it('moves to the new trade type when the chosen contract types are no longer offered', () => {
        const block = makeBlock({ trade_type: 'callput', first: 'DIGITOVER', second: 'DIGITUNDER' });

        block.populatePurchaseLists({ group: 'g' });

        expect(block.getFieldValue('PURCHASE_LIST')).toBe('CALL');
        expect(block.getFieldValue('PURCHASE_LIST_2')).toBe('PUT');
    });

    it('shows the predictions only on trade types that take one', () => {
        const block = makeBlock({ trade_type: 'callput' });

        block.populatePurchaseLists({ group: 'g' });
        expect(block.inputs.PREDICTION_1.isVisible()).toBe(false);
        expect(block.inputs.PREDICTION_2.isVisible()).toBe(false);
        expect(block.render).toHaveBeenCalledTimes(1);

        block.updatePredictionInputs('matchesdiffers');
        expect(block.inputs.PREDICTION_1.isVisible()).toBe(true);
        expect(block.inputs.PREDICTION_2.isVisible()).toBe(true);
        expect(block.render).toHaveBeenCalledTimes(2);

        // Nothing changes: no new render.
        block.updatePredictionInputs('overunder');
        expect(block.render).toHaveBeenCalledTimes(2);
    });

    it('fills its lists when it is added to the workspace or the trade type changes', () => {
        const block = makeBlock({ trade_type: 'evenodd' });
        const spy = jest.spyOn(block, 'populatePurchaseLists');

        block.onchange({ type: 'create', ids: ['pair'] });
        block.onchange({ type: 'change', name: 'TRADETYPE_LIST' });
        block.onchange({ type: 'change', name: 'AMOUNT' });

        expect(spy).toHaveBeenCalledTimes(2);
        expect(block.getFieldValue('PURCHASE_LIST')).toBe('DIGITEVEN');
        expect(block.getFieldValue('PURCHASE_LIST_2')).toBe('DIGITODD');
    });

    it('can only be placed in Purchase conditions', () => {
        expect(definition.restricted_parents).toEqual(['before_purchase']);
    });
});
