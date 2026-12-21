import { observer } from 'mobx-react-lite';
import SignalEngineChart from './signal-engine-chart';

// The Rise/Fall panel shows only the shared chart.
const RiseFallPanel = observer(() => (
    <div className='signal-engine-rf-panel'>
        <SignalEngineChart />
    </div>
));

export default RiseFallPanel;
