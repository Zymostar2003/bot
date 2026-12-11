import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';

// Market + asset dropdowns. The markets are the ones Charts offers (Derived, Forex, Stock
// Indices, Commodities, Cryptocurrencies); the asset list is that market's assets grouped by
// submarket. Both follow the Bot Builder's market, as Charts does.
const MarketBar = observer(() => {
    const { smart_analysis } = useStore();
    const { market, symbol, market_options, symbol_options, setMarket, setSymbol } = smart_analysis;

    return (
        <div className='smart-analysis-market-bar'>
            <SelectNative
                className='smart-analysis-market-bar__select smart-analysis-market-bar__select--market'
                list_items={market_options}
                value={market}
                should_show_empty_option={false}
                placeholder={localize('Market')}
                onChange={e => setMarket(e.target.value)}
            />
            <SelectNative
                className='smart-analysis-market-bar__select smart-analysis-market-bar__select--asset'
                list_items={symbol_options}
                value={symbol}
                should_show_empty_option={false}
                placeholder={localize('Asset')}
                onChange={e => setSymbol(e.target.value)}
            />
        </div>
    );
});

export default MarketBar;
