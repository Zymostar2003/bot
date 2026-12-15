import { AppIcon, IconText } from '@/components/shared/app-icon';
import { buildAiAnalysis } from '@/utils/scanner/ai-analysis';
import { TScanResult } from '@/utils/scanner/types';
import { Localize } from '@deriv-com/translations';

type TScannerWhyProps = {
    result: TScanResult;
};

// The stage findings and the advice built from the same numbers (utils/scanner/ai-analysis.ts),
// folded into one closed "Why?" section under a result so the card itself stays short.
const ScannerWhy = ({ result }: TScannerWhyProps) => {
    const { decision, watch, entryTrigger, reversalWarning } = buildAiAnalysis(result);

    return (
        <details className='scanner-why'>
            <summary className='scanner-why__summary'>
                <Localize i18n_default_text='Why?' />
            </summary>
            <ul className='scanner-why__list'>
                {result.reasons.map((reason, idx) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <li key={idx}>
                        <IconText text={reason} />
                    </li>
                ))}
                <li>
                    <IconText text={decision} />
                </li>
                <li>
                    <AppIcon name='eye' className='icon-text__icon' />
                    {watch}
                </li>
                <li>
                    <AppIcon name='bolt' className='icon-text__icon' color='var(--status-warning)' />
                    {entryTrigger}
                </li>
                <li className='scanner-why__warning'>
                    <AppIcon name='warning' className='icon-text__icon' />
                    {reversalWarning}
                </li>
            </ul>
        </details>
    );
};

export default ScannerWhy;
