import React from 'react';
import { AppIcon } from '@/components/shared/app-icon';
import { Localize, localize } from '@deriv-com/translations';
import './dtrader.scss';

// The full DTrader app (deployed separately from the dtrader-template repository) shown inside the bot.
// Its address comes from the DTRADER_URL build variable; that site must list this bot's address in
// its embed allow-list (brand.config.json embed.allowed_parent_origins or EMBED_ALLOWED_ORIGINS).
export const getDTraderUrl = (value = process.env.DTRADER_URL) => {
    try {
        const url = new URL(String(value ?? '').trim());
        return url.protocol === 'https:' ? url.toString() : '';
    } catch {
        return '';
    }
};

const DTrader = () => {
    const url = getDTraderUrl();

    if (!url) {
        return (
            <div className='dtrader-tab dtrader-tab--empty'>
                <AppIcon name='warning' size={24} />
                <p>
                    <Localize i18n_default_text='DTrader is not connected yet.' />
                </p>
            </div>
        );
    }

    return (
        <div className='dtrader-tab'>
            <iframe src={url} title={localize('DTrader')} allow='clipboard-write; fullscreen' />
            <a className='dtrader-tab__open' href={url} target='_blank' rel='noopener noreferrer'>
                <Localize i18n_default_text='Open in new tab' />
            </a>
        </div>
    );
};

export default DTrader;
