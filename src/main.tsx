import ReactDOM from 'react-dom/client';
import { AuthWrapper } from './app/AuthWrapper';
import DevToolsGuard from './components/devtools-guard';
import { AnalyticsInitializer } from './utils/analytics';
import { installChunkReload } from './utils/chunk-reload';
import { registerPWA } from './utils/pwa-utils';
import './styles/index.scss';

installChunkReload();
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
