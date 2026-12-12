import { TScanResult } from '@/utils/scanner/types';

// Short contract text for result cards and rows: "Rise", "Over 5", "Match 3".
// `dir` repeats the label in capitals ("FALL", "OVER 5"), so only its digit is kept.
export const getContractText = ({ ctLabel, dir, barrier }: Pick<TScanResult, 'ctLabel' | 'dir' | 'barrier'>) => {
    const digit = dir.split(' ').slice(1).join(' ') || (barrier != null ? String(barrier) : '');
    return digit ? `${ctLabel} ${digit}` : ctLabel;
};
