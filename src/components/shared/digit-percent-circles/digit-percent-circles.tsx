import { dPcts } from '@/utils/signal-engine/pro-signal';
import { TFullHistoryTick } from '@/utils/signal-engine/types';
import './digit-percent-circles.scss';

// Last-digit share of a market's recent ticks (callers pass up to the last 1000), as small
// coloured circles: green = most frequent, red = least, blue = the rest, orange ring = the
// latest tick's digit. Used by the Signal Engine chart and the Bot Builder's floating panel.
const SAMPLE_SIZE = 1000;

type TDigitPercentCirclesProps = {
    history: TFullHistoryTick[];
    className?: string;
};

const DigitPercentCircles = ({ history, className }: TDigitPercentCirclesProps) => {
    const classes = ['digit-percent-circles', className].filter(Boolean).join(' ');
    if (!history.length) {
        return <div className={`${classes} digit-percent-circles--empty`}>Waiting for ticks…</div>;
    }
    const pcts = dPcts(history, SAMPLE_SIZE);
    const values = pcts.map(p => p.pct);
    const max = Math.max(...values);
    const min = Math.min(...values);
    const last_digit = history[history.length - 1].digit;
    return (
        <div className={classes} aria-label='Digit percentages'>
            {pcts.map(({ digit, pct }) => {
                const tone = pct === max ? 'high' : pct === min ? 'low' : 'mid';
                return (
                    <div key={digit} className='digit-percent-circles__item'>
                        <span
                            className={`digit-percent-circles__circle digit-percent-circles__circle--${tone}${
                                digit === last_digit ? ' digit-percent-circles__circle--current' : ''
                            }`}
                        >
                            {digit}
                        </span>
                        <span className={`digit-percent-circles__pct digit-percent-circles__pct--${tone}`}>
                            {pct.toFixed(1)}%
                        </span>
                    </div>
                );
            })}
        </div>
    );
};

export default DigitPercentCircles;
