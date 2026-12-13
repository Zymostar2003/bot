import fs from 'fs';
import path from 'path';
import { configureDigitBot, configureEvenOddBot, isSameBot } from '../even-odd-bot';

const URM_XML = fs.readFileSync(path.resolve(__dirname, '../../../xml/deltaprime/universal-risk-manager.xml'), 'utf8');
const ASSET = { symbol: '1HZ100V', market: 'synthetic_index', submarket: 'random_index' };

const parse = (xml: string) => new DOMParser().parseFromString(xml, 'text/xml');
const fieldValues = (doc: Document, name: string) =>
    Array.from(doc.querySelectorAll(`field[name="${name}"]`)).map(f => f.textContent);
const tradeOptions = (doc: Document) => doc.querySelector('block[type="trade_definition_tradeoptions"]') as Element;

describe('configureDigitBot on the Universal Risk Manager', () => {
    it('sets the contract type to the signal instead of Both', () => {
        const doc = parse(configureEvenOddBot(URM_XML, { side: 'EVEN', ...ASSET }));
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(fieldValues(doc, 'TYPE_LIST')).toEqual(['DIGITEVEN']);
        expect(new Set(fieldValues(doc, 'PURCHASE_LIST'))).toEqual(new Set(['DIGITEVEN']));
        expect(fieldValues(doc, 'TRADETYPE_LIST')).toEqual(['evenodd']);
        expect(tradeOptions(doc).querySelector('mutation')?.getAttribute('has_prediction')).toBe('false');
        expect(tradeOptions(doc).querySelector('value[name="PREDICTION"]')).toBeNull();
    });

    it('sets Over/Under with the barrier as the Prediction', () => {
        const doc = parse(configureDigitBot(URM_XML, { contract: 'DIGITOVER', barrier: 3, ...ASSET }));
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(fieldValues(doc, 'SYMBOL_LIST')).toEqual(['1HZ100V']);
        expect(fieldValues(doc, 'TRADETYPECAT_LIST')).toEqual(['digits']);
        expect(fieldValues(doc, 'TRADETYPE_LIST')).toEqual(['overunder']);
        expect(fieldValues(doc, 'TYPE_LIST')).toEqual(['DIGITOVER']);
        expect(new Set(fieldValues(doc, 'PURCHASE_LIST'))).toEqual(new Set(['DIGITOVER']));
        const options = tradeOptions(doc);
        expect(options.querySelector('mutation')?.getAttribute('has_prediction')).toBe('true');
        expect(options.querySelector('value[name="PREDICTION"] field[name="NUM"]')?.textContent).toBe('3');
        // Duration and stake are kept.
        expect(options.querySelector('value[name="DURATION"]')).not.toBeNull();
        expect(options.querySelector('value[name="AMOUNT"]')).not.toBeNull();
    });

    it('sets Matches/Differs with its digit', () => {
        const doc = parse(configureDigitBot(URM_XML, { contract: 'DIGITDIFF', barrier: 4, ...ASSET }));
        expect(fieldValues(doc, 'TRADETYPE_LIST')).toEqual(['matchesdiffers']);
        expect(fieldValues(doc, 'TYPE_LIST')).toEqual(['DIGITDIFF']);
        expect(tradeOptions(doc).querySelector('value[name="PREDICTION"] field[name="NUM"]')?.textContent).toBe('4');
    });

    it('replaces an earlier Prediction rather than adding a second one', () => {
        const once = configureDigitBot(URM_XML, { contract: 'DIGITOVER', barrier: 2, ...ASSET });
        const doc = parse(configureDigitBot(once, { contract: 'DIGITUNDER', barrier: 7, ...ASSET }));
        expect(tradeOptions(doc).querySelectorAll('value[name="PREDICTION"]')).toHaveLength(1);
        expect(tradeOptions(doc).querySelector('value[name="PREDICTION"] field[name="NUM"]')?.textContent).toBe('7');
    });

    it('sets Rise/Fall (a Scanner pick) back from a digit contract, without a Prediction', () => {
        const digits = configureDigitBot(URM_XML, { contract: 'DIGITOVER', barrier: 3, ...ASSET });
        const doc = parse(configureDigitBot(digits, { contract: 'PUT', barrier: null, ...ASSET, symbol: 'JD25' }));
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(fieldValues(doc, 'SYMBOL_LIST')).toEqual(['JD25']);
        expect(fieldValues(doc, 'TRADETYPECAT_LIST')).toEqual(['callput']);
        expect(fieldValues(doc, 'TRADETYPE_LIST')).toEqual(['callput']);
        expect(fieldValues(doc, 'TYPE_LIST')).toEqual(['PUT']);
        expect(new Set(fieldValues(doc, 'PURCHASE_LIST'))).toEqual(new Set(['PUT']));
        expect(tradeOptions(doc).querySelector('mutation')?.getAttribute('has_prediction')).toBe('false');
        expect(tradeOptions(doc).querySelector('value[name="PREDICTION"]')).toBeNull();
    });
});

// What Bot Builder hands back for the bot after the user edited it: Blockly writes mutations as
// <mutation …></mutation>, and here Take Profit is 9 and Stop Loss 20 instead of 3 and 6.
const userCopy = () =>
    URM_XML.replace(/ collection="false"/, '')
        .replace(/<mutation([^>]*)\/>/g, '<mutation$1></mutation>')
        .replace(
            /(Take Profit<\/field>\s*<value name="VALUE">\s*<block type="math_number">\s*<field name="NUM">)3/,
            '$19'
        )
        .replace(
            /(Stop Loss<\/field>\s*<value name="VALUE">\s*<block type="math_number">\s*<field name="NUM">)6/,
            '$120'
        );
const initValue = (doc: Document, name: string) =>
    Array.from(doc.querySelectorAll('block[type="variables_set"]'))
        .find(b => b.querySelector(':scope > field[name="VAR"]')?.textContent === name)
        ?.querySelector(':scope > value[name="VALUE"] field[name="NUM"]')?.textContent;

describe("setting up a signal on the user's own copy of the bot", () => {
    it('recognises the bot by its variables', () => {
        expect(isSameBot(userCopy(), URM_XML)).toBe(true);
        expect(isSameBot(null, URM_XML)).toBe(false);
        const other =
            '<xml><variables><variable id="a">Stake</variable></variables><block type="trade_definition_tradeoptions"></block></xml>';
        expect(isSameBot(other, URM_XML)).toBe(false);
    });

    it('keeps the Run once at start values and changes only the trade', () => {
        const before = parse(userCopy());
        expect(initValue(before, 'Take Profit')).toBe('9');
        const doc = parse(configureDigitBot(userCopy(), { contract: 'DIGITUNDER', barrier: 6, ...ASSET }));
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(initValue(doc, 'Take Profit')).toBe('9');
        expect(initValue(doc, 'Stop Loss')).toBe('20');
        for (const name of ['Stake', 'Initial Stake', 'Martingale', 'Max Consecutive Losses']) {
            expect(initValue(doc, name)).toBe(initValue(before, name));
        }
        expect(fieldValues(doc, 'TYPE_LIST')).toEqual(['DIGITUNDER']);
        const options = tradeOptions(doc);
        expect(options.querySelectorAll('mutation')).toHaveLength(1);
        expect(options.querySelector('mutation')?.getAttribute('has_prediction')).toBe('true');
        expect(options.querySelector('value[name="PREDICTION"] field[name="NUM"]')?.textContent).toBe('6');
    });
});
