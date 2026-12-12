import fs from 'fs';
import path from 'path';
import { configureDigitBot, configureEvenOddBot } from '../even-odd-bot';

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
});
