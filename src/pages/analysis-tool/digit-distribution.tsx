import React from 'react';
import DigitCircle from '@/components/shared/digit-circle';
import { Localize, localize } from '@deriv-com/translations';
import { ANALYSIS_WINDOW, clampWindowSize, computeDigitStats, getExtremes } from './digit-utils';
import './digit-distribution.scss';

type TDigitDistribution = {
    digits: number[]; // last digit of each tick, oldest first
    symbolName: string;
    price: string;
    windowSize: number;
    onWindowSizeChange: (size: number) => void;
};

const DigitDistribution = ({ digits, symbolName, price, windowSize, onWindowSizeChange }: TDigitDistribution) => {
    const [draft, setDraft] = React.useState(String(windowSize));
    React.useEffect(() => setDraft(String(windowSize)), [windowSize]);

    const stats = React.useMemo(() => computeDigitStats(digits), [digits]);
    const { most, least } = getExtremes(stats.counts);
    const current_digit = digits.length ? digits[digits.length - 1] : null;

    const commitDraft = () => {
        const next = clampWindowSize(Number(draft));
        setDraft(String(next));
        if (next !== windowSize) onWindowSizeChange(next);
    };

    return (
        <section className='digit-distribution' aria-label={localize('Digit distribution')}>
            <div className='digit-distribution__header'>
                <div className='digit-distribution__market'>
                    <span className='digit-distribution__symbol'>{symbolName}</span>
                    <span className='digit-distribution__price'>{price || '—'}</span>
                </div>
                <label className='digit-distribution__window'>
                    <span>
                        <Localize i18n_default_text='Ticks window' />
                    </span>
                    <input
                        type='number'
                        min={ANALYSIS_WINDOW.MIN}
                        max={ANALYSIS_WINDOW.MAX}
                        step={50}
                        value={draft}
                        onChange={e => setDraft(e.target.value)}
                        onBlur={commitDraft}
                        onKeyDown={e => e.key === 'Enter' && commitDraft()}
                    />
                </label>
            </div>

            <h3 className='digit-distribution__title'>
                <Localize
                    i18n_default_text='Last {{count}} ticks digit distribution'
                    values={{ count: stats.total || windowSize }}
                />
            </h3>

            <div className='digit-circle-grid digit-distribution__digits'>
                {stats.percentages.map((percentage, digit) => (
                    <DigitCircle
                        key={digit}
                        digit={digit}
                        pct={percentage}
                        tone={most.includes(digit) ? 'most' : least.includes(digit) ? 'least' : 'none'}
                        is_current={digit === current_digit}
                    />
                ))}
            </div>

            <ul className='digit-distribution__legend'>
                <li className='digit-distribution__legend-item digit-distribution__legend-item--most'>
                    <Localize i18n_default_text='Most frequent' />
                </li>
                <li className='digit-distribution__legend-item digit-distribution__legend-item--least'>
                    <Localize i18n_default_text='Least frequent' />
                </li>
                <li className='digit-distribution__legend-item digit-distribution__legend-item--current'>
                    <Localize i18n_default_text='Current digit' />
                </li>
            </ul>
        </section>
    );
};

export default DigitDistribution;
