import { CONTRACT_TYPES, contractsForAsset, FILTER_TAB_CONTRACT_TYPES, SCAN_ASSETS } from '../constants';

const asset = (v: string) => SCAN_ASSETS.find(a => a.v === v)!;

describe('contractsForAsset', () => {
    it('scans Jump Indices for Rise/Fall only, since Deriv has no digit contracts on them', () => {
        expect(contractsForAsset(asset('JD25'), CONTRACT_TYPES)).toEqual(['CALL', 'PUT']);
    });

    it('leaves Jump Indices out of a digits-only tab', () => {
        expect(contractsForAsset(asset('JD10'), ['DIGITEVEN', 'DIGITODD'])).toEqual([]);
    });

    it('keeps every contract for Volatility Indices', () => {
        expect(contractsForAsset(asset('R_100'), CONTRACT_TYPES)).toEqual(CONTRACT_TYPES);
        expect(contractsForAsset(asset('1HZ25V'), CONTRACT_TYPES)).toEqual(CONTRACT_TYPES);
    });

    it('has a filter tab where Jump Indices still scan', () => {
        const tabs = Object.values(FILTER_TAB_CONTRACT_TYPES).map(cts => cts ?? CONTRACT_TYPES);
        expect(tabs.some(cts => contractsForAsset(asset('JD50'), cts).length > 0)).toBe(true);
    });
});
