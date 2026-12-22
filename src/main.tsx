/* eslint-disable simple-import-sort/imports -- the trail has to load before every other module */
// First, before any other code sets up handlers or timers (debug mode only; see debug-trail.ts).
import './utils/debug-trail';
// Before React handles any event (see network-event-priority.ts).
import './utils/network-event-priority';
import ReactDOM from 'react-dom/client';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { connectionStatus$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { AuthWrapper } from './app/AuthWrapper';
import DevToolsGuard from './components/devtools-guard';
import { AnalyticsInitializer } from './utils/analytics';
import { bootStep, isBootOffline, showBootNetworkState } from './utils/boot-progress';
import { installChunkReload } from './utils/chunk-reload';
import { startDebugConsole } from './utils/debug-console';
import { onNetworkStateChange, reportConnectionProblem, startNetworkRecovery } from './utils/network-recovery';
import { startPageLifecycle } from './utils/page-lifecycle';
import { registerPWA } from './utils/pwa-utils';
import './styles/index.scss';

startDebugConsole();
bootStep('engine');
installChunkReload();
// Watches the connection from the start, so a drop is noticed (and the page refreshed once it is back) even on an
// error page or while the app is still loading.
onNetworkStateChange(showBootNetworkState);
startNetworkRecovery({
    connection_status: connectionStatus$,
    reconnect: () => api_base.reconnectIfNotConnected(),
});
// One signal for "the page runs again" (Chrome on Android pauses, restores and switches networks under the page
// without the usual events): every live connection checks itself at once (see page-lifecycle.ts).
startPageLifecycle();
// The welcome screen already found the connection down: carry on from there (refresh once it is back).
if (isBootOffline()) reportConnectionProblem(true);
AnalyticsInitializer();
registerPWA()
    .then(registration => {
        if (registration) {
            console.log('PWA service worker registered successfully for Chrome');
        } else {
            console.log('PWA service worker disabled for non-Chrome browser');
        }
    })
    .catch(error => {
        console.error('PWA service worker registration failed:', error);
    });

ReactDOM.createRoot(document.getElementById('root')!).render(
    <>
        <AuthWrapper />
        <DevToolsGuard />
    </>
);
