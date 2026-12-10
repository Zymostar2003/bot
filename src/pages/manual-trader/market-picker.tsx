import React from 'react';
import classNames from 'classnames';
import ReactDOM from 'react-dom';
import { AppIcon } from '@/components/shared/app-icon';
import { Localize, localize } from '@deriv-com/translations';
import { getMarkets, TMarketSymbol } from './market-data';
import './market-picker.scss';

type TMarketPickerProps = {
    symbols: TMarketSymbol[];
    value: string;
    onChange: (symbol: string) => void;
    disabled?: boolean;
};

// DTrader-style market selector: a button showing the current market, opening a sheet with market tabs,
// search and the symbols grouped by submarket. Closed markets are listed but cannot be picked.
const MarketPicker = ({ symbols, value, onChange, disabled }: TMarketPickerProps) => {
    const [is_open, setOpen] = React.useState(false);
    const [market, setMarket] = React.useState('all');
    const [query, setQuery] = React.useState('');
    const markets = React.useMemo(() => getMarkets(symbols), [symbols]);
    const current = symbols.find(s => s.symbol === value);

    React.useEffect(() => {
        if (!is_open) return undefined;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [is_open]);

    const open = () => {
        setMarket(current?.market ?? 'all');
        setQuery('');
        setOpen(true);
    };

    const needle = query.trim().toLowerCase();
    const shown = symbols.filter(
        s =>
            (market === 'all' || needle || s.market === market) &&
            (!needle || s.display_name.toLowerCase().includes(needle) || s.symbol.toLowerCase().includes(needle))
    );
    const groups: { key: string; label: string; items: TMarketSymbol[] }[] = [];
    shown.forEach(s => {
        const key = `${s.market}/${s.submarket}`;
        let group = groups.find(g => g.key === key);
        if (!group) {
            group = { key, label: s.submarket_display_name, items: [] };
            groups.push(group);
        }
        group.items.push(s);
    });

    const sheet = (
        <div className='market-picker__overlay' onClick={() => setOpen(false)}>
            <div
                className='market-picker__sheet'
                role='dialog'
                aria-modal='true'
                aria-label={localize('Markets')}
                onClick={e => e.stopPropagation()}
            >
                <div className='market-picker__head'>
                    <h3>
                        <Localize i18n_default_text='Markets' />
                    </h3>
                    <button
                        type='button'
                        className='market-picker__close'
                        aria-label={localize('Close')}
                        onClick={() => setOpen(false)}
                    >
                        <AppIcon name='x-circle' size={20} />
                    </button>
                </div>
                <label className='market-picker__search'>
                    <AppIcon name='search' size={16} />
                    <input
                        type='search'
                        value={query}
                        placeholder={localize('Search markets')}
                        onChange={e => setQuery(e.target.value)}
                        autoFocus
                    />
                </label>
                <div className='market-picker__tabs' role='tablist'>
                    {[{ market: 'all', label: localize('All') }, ...markets].map(m => (
                        <button
                            key={m.market}
                            type='button'
                            role='tab'
                            aria-selected={market === m.market}
                            className={classNames('market-picker__tab', {
                                'market-picker__tab--active': market === m.market,
                            })}
                            onClick={() => setMarket(m.market)}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>
                <div className='market-picker__list'>
                    {!groups.length && (
                        <p className='market-picker__empty'>
                            <Localize i18n_default_text='No markets found.' />
                        </p>
                    )}
                    {groups.map(group => (
                        <section key={group.key} className='market-picker__group'>
                            <h4>{group.label}</h4>
                            {group.items.map(s => (
                                <button
                                    key={s.symbol}
                                    type='button'
                                    disabled={!s.is_open}
                                    className={classNames('market-picker__item', {
                                        'market-picker__item--active': s.symbol === value,
                                    })}
                                    onClick={() => {
                                        onChange(s.symbol);
                                        setOpen(false);
                                    }}
                                >
                                    <span>{s.display_name}</span>
                                    {!s.is_open && (
                                        <span className='market-picker__closed'>
                                            <Localize i18n_default_text='Closed' />
                                        </span>
                                    )}
                                </button>
                            ))}
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );

    return (
        <>
            <button
                type='button'
                className='market-picker__trigger'
                onClick={open}
                disabled={disabled || !symbols.length}
                aria-haspopup='dialog'
            >
                <span className='market-picker__trigger-text'>
                    <span className='market-picker__trigger-name'>{current?.display_name ?? value}</span>
                    {current && <span className='market-picker__trigger-market'>{current.market_display_name}</span>}
                </span>
                <AppIcon name='arrows-up-down' size={16} />
            </button>
            {is_open && ReactDOM.createPortal(sheet, document.body)}
        </>
    );
};

export default MarketPicker;
