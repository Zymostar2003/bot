import React from 'react';
import { AppIcon, IconText } from '@/components/shared/app-icon';
import { buildAiAnalysis } from '@/utils/scanner/ai-analysis';
import { TScanResult } from '@/utils/scanner/types';
import { Localize } from '@deriv-com/translations';

type TScannerAiAnalysisProps = {
    result: TScanResult;
};

// Faithful port of _scAIAnalyse's rendered card (reference: index-335-black-bars.html,
// lines 17993-18013) — always shown for the top result, not gated behind any button, same
// as the reference's own automatic call from _renderScoutResults (line 18277).
const ScannerAiAnalysis = ({ result }: TScannerAiAnalysisProps) => {
    const { decision, watch, entryTrigger, reversalWarning } = buildAiAnalysis(result);
    const decision_icon =
        result.quality === 'SIGNAL' ? (
            <AppIcon
                name='dot'
                className='icon-text__icon'
                color={result.score >= 80 ? 'var(--status-success)' : 'var(--status-warning)'}
            />
        ) : (
            <AppIcon name='warning' className='icon-text__icon' color='var(--status-warning)' />
        );

    return (
        <div className='scanner-ai-analysis'>
            <div className='scanner-ai-analysis__title'>
                <AppIcon name='bot' className='icon-text__icon' />
                <Localize i18n_default_text='Signal Analyst — {{asset}}' values={{ asset: result.assetLabel }} />
            </div>
            <div className='scanner-ai-analysis__line'>
                {decision_icon}
                <IconText text={decision} />
            </div>
            <div className='scanner-ai-analysis__line'>
                <AppIcon name='eye' className='icon-text__icon' />
                {watch}
            </div>
            <div className='scanner-ai-analysis__line'>
                <AppIcon name='bolt' className='icon-text__icon' color='var(--status-warning)' />
                {entryTrigger}
            </div>
            <div className='scanner-ai-analysis__warning'>
                <AppIcon name='warning' className='icon-text__icon' />
                {reversalWarning}
            </div>
        </div>
    );
};

export default ScannerAiAnalysis;
