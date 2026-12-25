import { botTickDuration, resetBotTickDuration } from '../bot-tick-duration';

const tradeOptions = (unit: string, ticks: number) =>
    `<xml><block type="trade_definition_tradeoptions"><field name="DURATIONTYPE_LIST">${unit}</field>` +
    `<value name="DURATION"><shadow type="math_number_positive"><field name="NUM">${ticks}</field></shadow></value>` +
    `</block></xml>`;

const setWorkspace = (xml: string | null) => {
    (window as unknown as { Blockly?: unknown }).Blockly =
        xml === null ? undefined : { derivWorkspace: {}, Xml: { workspaceToDom: () => ({}), domToText: () => xml } };
};

describe('botTickDuration', () => {
    beforeEach(() => resetBotTickDuration());
    afterAll(() => setWorkspace(null));

    it('reads the Duration of the bot in Bot Builder when it is in ticks', () => {
        setWorkspace(tradeOptions('t', 3));
        expect(botTickDuration()).toBe(3);
    });

    it('is 1 with no bot loaded or a duration that is not in ticks', () => {
        setWorkspace(null);
        expect(botTickDuration()).toBe(1);
        resetBotTickDuration();
        setWorkspace(tradeOptions('s', 15));
        expect(botTickDuration()).toBe(1);
    });

    it('reads the workspace at most every 10 seconds', () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        setWorkspace(tradeOptions('t', 5));
        expect(botTickDuration()).toBe(5);
        setWorkspace(tradeOptions('t', 2));
        now.mockReturnValue(1_005_000);
        expect(botTickDuration()).toBe(5);
        now.mockReturnValue(1_010_001);
        expect(botTickDuration()).toBe(2);
        now.mockRestore();
    });
});
