import React from 'react';
import classNames from 'classnames';
import './digit-circle.scss';

export type TDigitCircleTone = 'most' | 'second_most' | 'second_least' | 'least' | 'none';

type TDigitCircleProps = {
    digit: number;
    pct: number;
    tone?: TDigitCircleTone;
    is_current?: boolean;
    is_selected?: boolean;
    trend?: 'up' | 'down';
    onClick?: () => void;
    className?: string;
};

// One round digit used by every digit-stats view: dark disc with a thick half-circle arc on its
// inner edge — green for the most frequent digit, pink for the 2nd most, orange for the 2nd
// least, red for the least — and a red pointer above the latest tick's digit.
const DigitCircle = ({
    digit,
    pct,
    tone = 'none',
    is_current,
    is_selected,
    trend,
    onClick,
    className,
}: TDigitCircleProps) => {
    const Tag = onClick ? 'button' : 'div';
    return (
        <div className={classNames('digit-circle', className)}>
            <span
                className={classNames('digit-circle__pointer', { 'digit-circle__pointer--on': is_current })}
                aria-hidden
            />
            <Tag
                {...(onClick ? { type: 'button' as const, onClick, 'aria-pressed': !!is_selected } : {})}
                className={classNames('digit-circle__disc', `digit-circle__disc--${tone}`, {
                    'digit-circle__disc--selected': is_selected,
                })}
                aria-current={is_current ? 'true' : undefined}
            >
                <span className='digit-circle__digit'>{digit}</span>
                <span className='digit-circle__pct'>{pct.toFixed(1)}%</span>
                {trend && (
                    <span className={`digit-circle__trend digit-circle__trend--${trend}`} aria-hidden>
                        {trend === 'up' ? '▲' : '▼'}
                    </span>
                )}
            </Tag>
        </div>
    );
};

// Indexes of the highest and lowest values (ties included); empty when all are equal.
export const getDigitExtremes = (pcts: number[]) => {
    const max = Math.max(...pcts);
    const min = Math.min(...pcts);
    if (max === min) return { most: [] as number[], least: [] as number[] };
    return {
        most: pcts.flatMap((p, i) => (p === max ? [i] : [])),
        least: pcts.flatMap((p, i) => (p === min ? [i] : [])),
    };
};

export const getDigitTone = (digit: number, ext: { most: number[]; least: number[] }): TDigitCircleTone =>
    ext.most.includes(digit) ? 'most' : ext.least.includes(digit) ? 'least' : 'none';

export default DigitCircle;
