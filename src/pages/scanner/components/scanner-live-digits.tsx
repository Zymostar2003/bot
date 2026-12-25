import { observer } from 'mobx-react-lite';
import { AppIcon } from '@/components/shared/app-icon';
import DigitPercentCircles from '@/components/shared/digit-percent-circles';
import { Localize } from '@deriv-com/translations';
import DigitStrip from '../../signal-engine/components/digit-strip';
import { useScannerStore } from '../use-scanner-store';

// Live panel for the scan's top asset. Digit contracts show the same digit circles as the
// Signal Engine chart (shared DigitPercentCircles, which ships its own styles); Rise/Fall shows
// the last 50 ticks as R/F dots instead, since digit shares mean nothing for it.
const ScannerLiveDigits = observer(() => {
    const scanner_store = useScannerStore();
    const { top_result, live_asset, live_tick_history, live_full_history } = scanner_store;

    if (!top_result || !live_asset) return null;

    // Rise/Fall is a price-direction contract, not a digit contract — a digit-percentage grid
    // is meaningless for it, so show a Last 50 rise/fall tick strip instead of the digit grid
    // entirely (not alongside it).
    if (top_result.ct === 'CALL' || top_result.ct === 'PUT') {
        const last_50 = live_full_history.slice(-50);
        return (
            <div className='scanner-live-digits'>
                <div className='scanner-live-digits__header'>
                    <span className='scanner-live-digits__title'>
                        <AppIcon name='radio' className='icon-text__icon' />
                        <Localize i18n_default_text='Last 50 ticks' />
                    </span>
                    {last_50.length < 50 && <span className='scanner-live-digits__count'>{last_50.length} / 50</span>}
                </div>
                {!!last_50.length && (
                    <DigitStrip
                        ticks={last_50}
                        // A flat tick is neither a Rise nor a Fall: '=', grey.
                        getDotStyle={t => ({
                            label: t.diff > 0 ? 'R' : t.diff < 0 ? 'F' : '=',
                            color:
                                t.diff > 0
                                    ? 'var(--status-success)'
                                    : t.diff < 0
                                      ? 'var(--status-danger)'
                                      : 'var(--text-less-prominent)',
                        })}
                    />
                )}
            </div>
        );
    }

    const tick_count = Math.min(live_tick_history.length, 1000);

    return (
        <div className='scanner-live-digits'>
            <div className='scanner-live-digits__header'>
                <span className='scanner-live-digits__title'>
                    <AppIcon name='radio' className='icon-text__icon' />
                    <Localize i18n_default_text='Live digits' />
                </span>
                {tick_count < 1000 && <span className='scanner-live-digits__count'>{tick_count} / 1000</span>}
            </div>
            <DigitPercentCircles history={live_full_history} />
        </div>
    );
});

export default ScannerLiveDigits;
