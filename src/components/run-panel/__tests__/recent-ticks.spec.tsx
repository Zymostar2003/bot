import { directions, lastDigits, readBotMarket } from '../recent-ticks';

describe('recent ticks strip', () => {
    it('shows the last 9 digits with the market decimals', () => {
        const quotes = [100.01, 100.11, 100.22, 100.3, 100.44, 100.55, 100.66, 100.79, 100.87, 100.98];
        expect(lastDigits(quotes, 2).map(item => item.label)).toEqual(['1', '2', '0', '4', '5', '6', '9', '7', '8']);
        expect(lastDigits([100.5], 2)[0]).toEqual({ label: '0', tone: 'even' });
    });

    it('shows R for a rise, F for a fall and = for no change', () => {
        expect(directions([1, 2, 1, 1, 3, 2, 5]).map(item => item.label)).toEqual(['R', 'F', '=', 'R', 'F', 'R']);
    });

    it('keeps only the last 9 directions', () => {
        expect(directions([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toHaveLength(9);
    });

    describe('readBotMarket', () => {
        const setWorkspace = (fields: Record<string, Record<string, string>> | null) => {
            (window as unknown as { Blockly?: unknown }).Blockly = fields
                ? {
                      derivWorkspace: {
                          getBlocksByType: (type: string) =>
                              fields[type] ? [{ getFieldValue: (name: string) => fields[type][name] ?? null }] : [],
                      },
                  }
                : undefined;
        };

        afterEach(() => setWorkspace(null));

        it('uses digits on Volatility 100 (1s) when no bot is loaded', () => {
            setWorkspace(null);
            expect(readBotMarket()).toEqual({ symbol: '1HZ100V', mode: 'digits' });
        });

        it("follows the loaded bot's market and trade type", () => {
            setWorkspace({
                trade_definition_market: { SYMBOL_LIST: 'R_50' },
                trade_definition_tradetype: { TRADETYPECAT_LIST: 'digits' },
            });
            expect(readBotMarket()).toEqual({ symbol: 'R_50', mode: 'digits' });
            setWorkspace({
                trade_definition_market: { SYMBOL_LIST: 'R_10' },
                trade_definition_tradetype: { TRADETYPECAT_LIST: 'callput' },
            });
            expect(readBotMarket()).toEqual({ symbol: 'R_10', mode: 'risefall' });
        });
    });
});
