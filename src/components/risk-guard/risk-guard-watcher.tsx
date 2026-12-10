import React from 'react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { risk_guard } from './risk-guard-state';
import { useRiskGuardStatus } from './use-risk-guard-status';
import './risk-guard.scss';

// Always mounted: stops the running bot the moment the current run crosses a Risk guard limit,
// and says why.
const RiskGuardWatcher = observer(() => {
    const { run_panel } = useStore();
    const status = useRiskGuardStatus();
    const stopped_run_ref = React.useRef('');

    React.useEffect(() => {
        if (!status.breach || !run_panel.is_running || stopped_run_ref.current === run_panel.run_id) return;
        stopped_run_ref.current = run_panel.run_id;
        risk_guard.setLastStop(status.breach);
        run_panel.onStopButtonClick();
    }, [status.breach, run_panel, run_panel.is_running, run_panel.run_id]);

    if (!risk_guard.last_stop) return null;
    return (
        <div className='risk-guard-banner' role='alert'>
            <span>
                <strong>Risk guard stopped the bot.</strong> {risk_guard.last_stop}
            </span>
            <button type='button' aria-label='Dismiss' onClick={() => risk_guard.setLastStop(null)}>
                OK
            </button>
        </div>
    );
});

export default RiskGuardWatcher;
