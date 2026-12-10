export type TTick = { epoch: number; quote: number };

export const ANALYSIS_WINDOW = Object.freeze({ MIN: 50, MAX: 5000, DEFAULT: 1000 });

export const clampWindowSize = (value: number) => {
    if (!Number.isFinite(value)) return ANALYSIS_WINDOW.DEFAULT;
    return Math.min(Math.max(Math.round(value), ANALYSIS_WINDOW.MIN), ANALYSIS_WINDOW.MAX);
};

// Last digit of a quote at the symbol's decimal places, so trailing zeros count (e.g. 1234.50 -> 0).
export const getLastDigit = (quote: number, pip_size: number) => Number(Number(quote).toFixed(pip_size).slice(-1));

export type TDigitStats = {
    counts: number[];
    percentages: number[];
    total: number;
    even_percentage: number;
    odd_percentage: number;
};

export const computeDigitStats = (digits: number[]): TDigitStats => {
    const counts = Array.from({ length: 10 }, () => 0);
    digits.forEach(digit => {
        if (digit >= 0 && digit <= 9) counts[digit] += 1;
    });
    const total = counts.reduce((sum, count) => sum + count, 0);
    const toPercentage = (count: number) => (total ? (count / total) * 100 : 0);
    const even_count = counts.filter((_, digit) => digit % 2 === 0).reduce((sum, count) => sum + count, 0);

    return {
        counts,
        percentages: counts.map(toPercentage),
        total,
        even_percentage: toPercentage(even_count),
        odd_percentage: total ? 100 - toPercentage(even_count) : 0,
    };
};

// Indices of the highest and lowest counts. Ties resolve to every tied digit; nothing is highlighted
// until there is data, or when every digit has the same count.
export const getExtremes = (counts: number[]) => {
    const max = Math.max(...counts);
    const min = Math.min(...counts);
    if (!max || max === min) return { most: [] as number[], least: [] as number[] };
    return {
        most: counts.flatMap((count, digit) => (count === max ? [digit] : [])),
        least: counts.flatMap((count, digit) => (count === min ? [digit] : [])),
    };
};
