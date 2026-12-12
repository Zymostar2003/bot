import classNames from 'classnames';
import { AppIcon } from '@/components/shared/app-icon';
import { TScanResult } from '@/utils/scanner/types';
import { Localize } from '@deriv-com/translations';
import { getContractText } from './contract-text';
import ScannerBrainBadge from './scanner-brain-badge';
import ScannerScoreBar from './scanner-score-bar';
import ScannerWhy from './scanner-why';

type TScannerResultCardProps = {
    result: TScanResult;
    onApply: (result: TScanResult) => void;
    onDismiss: (result: TScanResult) => void;
    onFindEntry: (result: TScanResult) => void;
};

const TREND_ICON: Record<string, string> = { up: '▲', down: '▼', flat: '—' };

// The top-scored result: a short headline (Signal / Watch, asset, contract, score) and the actions.
// The reasons and analyst notes sit in the closed "Why?" section below.
const ScannerResultCard = ({ result, onApply, onDismiss, onFindEntry }: TScannerResultCardProps) => {
    const is_signal = result.quality === 'SIGNAL';
    return (
        <div className={`scanner-result-card scanner-result-card--${is_signal ? 'signal' : 'watch'}`}>
            <div className='scanner-result-card__main'>
                <span className='scanner-result-card__banner'>
                    {is_signal ? (
                        <>
                            <AppIcon name='flame' className='icon-text__icon' color='var(--status-warning)' />
                            <Localize i18n_default_text='Signal' />
                        </>
                    ) : (
                        <>
                            <AppIcon name='eye' className='icon-text__icon' />
                            <Localize i18n_default_text='Watch' />
                        </>
                    )}
                </span>
                <span className='scanner-result-card__asset'>{result.assetLabel}</span>
                <span className='scanner-result-card__contract'>{getContractText(result)}</span>
                <ScannerBrainBadge brain={result.brain} />
                {result.trend && (
                    <span
                        className={classNames(
                            'scanner-result-card__trend',
                            `scanner-result-card__trend--${result.trend}`
                        )}
                    >
                        {TREND_ICON[result.trend]}
                    </span>
                )}
            </div>
            <ScannerScoreBar score={result.score} quality={result.quality} />
            <div className='scanner-result-card__actions'>
                <button type='button' className='scanner-result-card__apply' onClick={() => onApply(result)}>
                    <Localize i18n_default_text='Apply' />
                </button>
                <button type='button' className='scanner-result-card__find-entry' onClick={() => onFindEntry(result)}>
                    <AppIcon name='crosshair' size={12} />
                    <Localize i18n_default_text='Find entry' />
                </button>
                <button type='button' className='scanner-result-card__dismiss' onClick={() => onDismiss(result)}>
                    <Localize i18n_default_text='Dismiss' />
                </button>
            </div>
            <ScannerWhy result={result} />
        </div>
    );
};

export default ScannerResultCard;
