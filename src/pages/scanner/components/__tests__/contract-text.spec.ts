import { getContractText } from '../contract-text';

describe('getContractText', () => {
    it('drops the capitalised direction that repeats the label', () => {
        expect(getContractText({ ctLabel: 'Fall', dir: 'FALL', barrier: null })).toBe('Fall');
        expect(getContractText({ ctLabel: 'Even', dir: 'EVEN', barrier: null })).toBe('Even');
    });

    it('keeps the digit of digit contracts', () => {
        expect(getContractText({ ctLabel: 'Over', dir: 'OVER 5', barrier: 5 })).toBe('Over 5');
        expect(getContractText({ ctLabel: 'Match', dir: 'MATCH 3', barrier: 3 })).toBe('Match 3');
    });

    it('falls back to the barrier when the direction has no digit', () => {
        expect(getContractText({ ctLabel: 'Under', dir: 'UNDER', barrier: 4 })).toBe('Under 4');
    });
});
