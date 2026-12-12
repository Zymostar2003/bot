import { AppIcon } from '@/components/shared/app-icon';
import { TScanResult } from '@/utils/scanner/types';
import { Localize } from '@deriv-com/translations';
import { getContractText } from './contract-text';
import ScannerScoreBar from './scanner-score-bar';
import ScannerWhy from './scanner-why';

type TScannerWatchCardProps = {
    result: TScanResult;
};

// Shown when nothing in the scan cleared the signal bar: the closest candidate, for reference only.
// No Apply/Dismiss: applying a combo that didn't qualify to the bot would be misleading (see the
// signal-only boundary in TradeSetupStore.applyFromScanner).
const ScannerWatchCard = ({ result }: TScannerWatchCardProps) => (
    <div className='scanner-result-card scanner-result-card--reject'>
        <div className='scanner-result-card__banner'>
            <AppIcon name='search' className='icon-text__icon' />
            <Localize i18n_default_text='No signal yet · closest match' />
        </div>
        <div className='scanner-result-card__main'>
            <span className='scanner-result-card__asset'>{result.assetLabel}</span>
            <span className='scanner-result-card__contract'>{getContractText(result)}</span>
        </div>
        <ScannerScoreBar score={result.score} quality={result.quality} />
        <ScannerWhy result={result} />
    </div>
);

export default ScannerWatchCard;
