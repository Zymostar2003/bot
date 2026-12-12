import { observer } from 'mobx-react-lite';
import SelectNative from '@/components/shared_ui/select-native';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';

// Faithful port of the reference's mkt-bar row — #mkt-select (asset, grouped by category)
// and #tf-select (timeframe, grouped Minutes/Hours) — reference: index-335-black-bars.html,
// lines 11978-12004. A Market dropdown (every market Charts offers) comes first; the asset
// dropdown lists that market's assets grouped by submarket (see SignalEngineStore.symbol_options).
export const TIMEFRAME_OPTIONS = [
    { text: '1 min', value: '60', group: localize('Minutes') },
    { text: '2 min', value: '120', group: localize('Minutes') },
    { text: '3 min', value: '180', group: localize('Minutes') },
    { text: '5 min', value: '300', group: localize('Minutes') },
    { text: '10 min', value: '600', group: localize('Minutes') },
    { text: '15 min', value: '900', group: localize('Minutes') },
    { text: '30 min', value: '1800', group: localize('Minutes') },
    { text: '1 hr', value: '3600', group: localize('Hours') },
    { text: '2 hr', value: '7200', group: localize('Hours') },
    { text: '4 hr', value: '14400', group: localize('Hours') },
    { text: '8 hr', value: '28800', group: localize('Hours') },
    { text: '24 hr', value: '86400', group: localize('Hours') },
];

const SignalEngineToolbar = observer(() => {
    const { signal_engine } = useStore();
    const { market, symbol, granularity, market_options, symbol_options, setMarket, setSymbol, setGranularity } =
        signal_engine;

    return (
        <div className='signal-engine-toolbar'>
            <SelectNative
                className='signal-engine-toolbar__select signal-engine-toolbar__select--market'
                list_items={market_options}
                value={market}
                should_show_empty_option={false}
                placeholder={localize('Market')}
                onChange={e => setMarket(e.target.value)}
            />
            <SelectNative
                className='signal-engine-toolbar__select signal-engine-toolbar__select--asset'
                list_items={symbol_options}
                value={symbol}
                should_show_empty_option={false}
                placeholder={localize('Asset')}
                onChange={e => setSymbol(e.target.value)}
            />
            <SelectNative
                className='signal-engine-toolbar__select signal-engine-toolbar__select--timeframe'
                list_items={TIMEFRAME_OPTIONS}
                value={String(granularity)}
                should_show_empty_option={false}
                placeholder={localize('Timeframe')}
                onChange={e => setGranularity(Number(e.target.value))}
            />
        </div>
    );
});

export default SignalEngineToolbar;
