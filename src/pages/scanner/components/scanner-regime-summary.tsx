import { TRegimeCounts } from '@/utils/scanner/types';
import { Localize } from '@deriv-com/translations';

type TScannerRegimeSummaryProps = {
    regime_counts: TRegimeCounts;
};

const REGIME_LABEL: Record<keyof TRegimeCounts, string> = {
    quiet: 'Quiet',
    normal: 'Normal',
    volatile: 'Volatile',
    spiking: 'Spiking',
};

// Only the risky states get a note; a quiet or normal market needs none.
const REGIME_NOTE: Partial<Record<keyof TRegimeCounts, string>> = {
    volatile: 'trade with care',
    spiking: 'better to wait',
};

// One line with the market state most assets were in during the scan (from ScannerStore's
// per-asset dsRegime() tally). It explains a scan that found little, without a block of text.
const ScannerRegimeSummary = ({ regime_counts }: TScannerRegimeSummaryProps) => {
    const total = regime_counts.quiet + regime_counts.normal + regime_counts.volatile + regime_counts.spiking;
    if (!total) return null;

    const dominant = (Object.keys(regime_counts) as (keyof TRegimeCounts)[]).reduce((a, b) =>
        regime_counts[b] > regime_counts[a] ? b : a
    );
    const note = REGIME_NOTE[dominant];

    return (
        <div className={`scanner-regime-summary scanner-regime-summary--${dominant}`}>
            <span className='scanner-regime-summary__dot' />
            <Localize i18n_default_text='Market: {{state}}' values={{ state: REGIME_LABEL[dominant] }} />
            {note && <span className='scanner-regime-summary__note'>· {note}</span>}
        </div>
    );
};

export default ScannerRegimeSummary;
