import { localize } from '@deriv-com/translations';
import { config } from '../../../../constants/config';
import { getContractTypeOptions } from '../../../shared';
import { excludeOptionFromContextMenu, modifyContextMenu } from '../../../utils';

const TYPE_FIELDS = ['PURCHASE_LIST', 'PURCHASE_LIST_2'];
const PREDICTION_INPUTS = ['PREDICTION_1', 'PREDICTION_2'];

// Buys two contracts on the same tick, e.g. Over 5 and Under 4 (see tradeEngine/trade/PurchasePair.js). Each contract
// can have its own prediction on the trade types that take one (Over/Under, Matches/Differs, High/Low ticks).
window.Blockly.Blocks.purchase_pair = {
    init() {
        this.jsonInit(this.definition());

        // Like Purchase: the last block of its statement-stack.
        this.setNextStatement(false);
    },
    definition() {
        return {
            message0: localize('Purchase {{ first_type }} and {{ second_type }} at the same time', {
                first_type: '%1',
                second_type: '%2',
            }),
            args0: TYPE_FIELDS.map(name => ({ type: 'field_dropdown', name, options: [['', '']] })),
            message1: localize('First prediction {{ prediction }}', { prediction: '%1' }),
            args1: [{ type: 'input_value', name: PREDICTION_INPUTS[0], check: 'Number' }],
            message2: localize('Second prediction {{ prediction }}', { prediction: '%1' }),
            args2: [{ type: 'input_value', name: PREDICTION_INPUTS[1], check: 'Number' }],
            previousStatement: null,
            colour: window.Blockly.Colours.Special1.colour,
            colourSecondary: window.Blockly.Colours.Special1.colourSecondary,
            colourTertiary: window.Blockly.Colours.Special1.colourTertiary,
            tooltip: localize('This block purchases two contracts on the same tick.'),
            category: window.Blockly.Categories.Before_Purchase,
        };
    },
    meta() {
        return {
            display_name: localize('Purchase two at the same time'),
            description: localize(
                'Use this block to buy two contracts on the same tick, for example Over 5 and Under 4. On Over/Under, Matches/Differs and High/Low ticks each contract has its own prediction; on other trade types the predictions are not used. Restart trading conditions run once both contracts have finished: the result is a win when the two together made a profit. This block can only be used within the Purchase conditions block.'
            ),
            key_words: localize('buy two pair both hedge'),
        };
    },
    onchange(event) {
        if (!this.workspace || window.Blockly.derivWorkspace.isFlyoutVisible || this.workspace.isDragging()) {
            return;
        }

        if (event.type === window.Blockly.Events.BLOCK_CREATE && event.ids.includes(this.id)) {
            this.populatePurchaseLists(event);
        } else if (event.type === window.Blockly.Events.BLOCK_CHANGE) {
            if (event.name === 'TYPE_LIST' || event.name === 'TRADETYPE_LIST') {
                this.populatePurchaseLists(event);
            }
        } else if (event.type === window.Blockly.Events.BLOCK_DRAG && !event.isStart && event.blockId === this.id) {
            const options = this.getField(TYPE_FIELDS[0]).menuGenerator_; // eslint-disable-line

            if (options[0][0] === '') {
                this.populatePurchaseLists(event);
            }
        }
    },
    populatePurchaseLists(event) {
        const trade_definition_block = this.workspace.getTradeDefinitionBlock();

        if (!trade_definition_block) {
            return;
        }

        const trade_type_block = trade_definition_block.getChildByType('trade_definition_tradetype');
        const trade_type = trade_type_block.getFieldValue('TRADETYPE_LIST');
        // Both contract types of the trade type, whichever one the Trade parameters' contract type is set to.
        const contract_type_options = getContractTypeOptions('both', trade_type);

        TYPE_FIELDS.forEach((name, index) => {
            const field = this.getField(name);
            const current = field.getValue();
            const is_available = contract_type_options.some(option => option[1] === current);
            // A new block buys the trade type's two contract types, e.g. Over and Under.
            const fallback = (contract_type_options[index] ?? contract_type_options[0])?.[1];

            field.updateOptions(contract_type_options, {
                default_value: is_available ? current : fallback,
                event_group: event.group,
                should_pretend_empty: true,
            });
        });

        this.updatePredictionInputs(trade_type);
    },
    updatePredictionInputs(trade_type) {
        const has_prediction = config().PREDICTION_TRADE_TYPES.includes(trade_type);
        let has_changed = false;

        PREDICTION_INPUTS.forEach(name => {
            const input = this.getInput(name);
            if (input && input.isVisible() !== has_prediction) {
                input.setVisible(has_prediction);
                has_changed = true;
            }
        });

        if (has_changed && this.rendered) {
            this.render();
        }
    },
    customContextMenu(menu) {
        const menu_items = [localize('Enable Block'), localize('Disable Block')];
        excludeOptionFromContextMenu(menu, menu_items);
        modifyContextMenu(menu);
    },
    restricted_parents: ['before_purchase'],
};

window.Blockly.JavaScript.javascriptGenerator.forBlock.purchase_pair = block => {
    const { javascriptGenerator } = window.Blockly.JavaScript;
    const [first_type, second_type] = TYPE_FIELDS.map(name => block.getFieldValue(name));
    // No prediction given: the one in Trade options is used (the engine also ignores them on trade types without one).
    const [first_prediction, second_prediction] = PREDICTION_INPUTS.map(
        name => javascriptGenerator.valueToCode(block, name, javascriptGenerator.ORDER_ATOMIC) || 'undefined'
    );

    return `Bot.purchasePair('${first_type}', ${first_prediction}, '${second_type}', ${second_prediction});\n`;
};
