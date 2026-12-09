import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { Localize, localize } from '@deriv-com/translations';
import { useScannerStore } from '../use-scanner-store';
import { IconBolt, IconStop } from './scanner-icons';
import ScannerSettings from './scanner-settings';

// Faithful port of the scout-scan-btn / scout-stop-btn + #scout-prog-bar/#scout-prog-sym
// (reference/index-335-black-bars.html, lines 17252 and setBar() calls throughout
// _runScan, e.g. lines 16839-16846, 17012, 17047-17050). Scan-count repeat is deferred
// (v1 always scans once) so there is no "repeat in Ns…" state here.
const ScannerScanControls = observer(() => {
    const scanner_store = useScannerStore();
    const { is_scanning, progress, progress_text, scan, stop } = scanner_store;

    return (
        <div className='scanner__scan-controls'>
            <div className='scanner__toolbar'>
                <ScannerSettings />
                <button
                    type='button'
                    className={classNames('scanner__scan-btn', { 'scanner__scan-btn--stop': is_scanning })}
                    onClick={is_scanning ? stop : scan}
                >
                    {is_scanning ? <IconStop size={16} /> : <IconBolt size={16} />}
                    <span>{is_scanning ? localize('Stop Scan') : localize('Scan All Assets')}</span>
                </button>
            </div>
            <div className='scanner__progress'>
                <div className='scanner__progress-track'>
                    <div className='scanner__progress-fill' style={{ width: `${progress}%` }} />
                </div>
                <span className='scanner__progress-text'>
                    {progress_text || <Localize i18n_default_text='Ready to scan' />}
                </span>
            </div>
        </div>
    );
});

export default ScannerScanControls;
