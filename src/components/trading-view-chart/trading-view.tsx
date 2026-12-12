import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';

const CHART_URL = 'https://charts.deriv.com/deriv';

export const getTradingViewUrl = (is_dark: boolean) =>
    `${CHART_URL}?hide-signup=true&theme=${is_dark ? 'dark' : 'light'}`;

// Deriv's chart site in an iframe. It is another site, so the app's theme CSS can't reach
// inside it: the theme goes in the URL instead, and the iframe reloads when the theme changes.
const TradingViewComponent = observer(() => {
    const { ui } = useStore();
    const is_dark = !!ui?.is_dark_mode_on;

    return (
        <iframe
            id='trading-view-iframe'
            title='TradingView'
            style={{ width: '100%', height: '100%', border: 0, backgroundColor: is_dark ? '#151717' : '#fff' }}
            src={getTradingViewUrl(is_dark)}
        />
    );
});

export default TradingViewComponent;
