import { useEffect, useState } from 'react';
import { AppIcon } from '@/components/shared/app-icon';
import { isLocal } from '@/components/shared/utils/config/config';
import './devtools-guard.scss';

// TODO: replace with the real Dollarprinter.com links.
const SOCIAL_LINKS = {
    whatsapp: 'https://wa.me/',
    telegram: 'https://t.me/',
};

// Gap (CSS px) between the outer window and the page viewport that means a docked DevTools panel.
const SIZE_THRESHOLD = 160;
const CHECK_INTERVAL_MS = 1000;

const isTouchDevice = () => window.matchMedia?.('(pointer: coarse)').matches;

const isDevToolsDocked = () =>
    window.outerWidth - window.innerWidth > SIZE_THRESHOLD || window.outerHeight - window.innerHeight > SIZE_THRESHOLD;

const isBlockedShortcut = (e: KeyboardEvent) => {
    const key = e.key.toUpperCase();
    const ctrl_or_cmd = e.ctrlKey || e.metaKey;
    if (key === 'F12') return true;
    // Ctrl+Shift+I/J/C (Windows/Linux), Cmd+Option+I/J/C (macOS)
    if (ctrl_or_cmd && (e.shiftKey || e.altKey) && ['I', 'J', 'C'].includes(key)) return true;
    // View source
    if (ctrl_or_cmd && key === 'U') return true;
    return false;
};

const DevToolsGuard = () => {
    const [is_blocked, setIsBlocked] = useState(false);
    const is_enabled = !isLocal() && !isTouchDevice();

    useEffect(() => {
        if (!is_enabled) return;

        const block = () => setIsBlocked(true);

        const onKeyDown = (e: KeyboardEvent) => {
            if (!isBlockedShortcut(e)) return;
            e.preventDefault();
            e.stopPropagation();
            block();
        };
        const onContextMenu = (e: MouseEvent) => e.preventDefault();
        const check = () => {
            if (isDevToolsDocked()) block();
        };

        check();
        const interval = window.setInterval(check, CHECK_INTERVAL_MS);
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('contextmenu', onContextMenu, true);
        window.addEventListener('resize', check);

        return () => {
            window.clearInterval(interval);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('contextmenu', onContextMenu, true);
            window.removeEventListener('resize', check);
        };
    }, [is_enabled]);

    if (!is_blocked) return null;

    return (
        <div className='devtools-guard' role='alertdialog' aria-modal='true' aria-labelledby='devtools-guard-title'>
            <div className='devtools-guard__card'>
                <p className='devtools-guard__eyebrow'>Access restricted</p>
                <p className='devtools-guard__shield'>
                    <AppIcon name='warning' className='icon-text__icon' />
                    Dollarprinter.com Danger Shield
                </p>
                <h1 id='devtools-guard-title' className='devtools-guard__title'>
                    Restricted danger zone
                </h1>
                <p className='devtools-guard__text'>
                    Developer tools are blocked on Dollarprinter.com. Close inspection tools and reload the page to
                    continue.
                </p>
                <p className='devtools-guard__siren'>Alarm siren arming...</p>
                <p className='devtools-guard__follow'>Follow Dollarprinter.com</p>
                <div className='devtools-guard__links'>
                    <a href={SOCIAL_LINKS.whatsapp} target='_blank' rel='noopener noreferrer'>
                        <AppIcon name='chat' className='icon-text__icon' />
                        WhatsApp
                    </a>
                    <a href={SOCIAL_LINKS.telegram} target='_blank' rel='noopener noreferrer'>
                        <AppIcon name='send' className='icon-text__icon' />
                        Telegram
                    </a>
                </div>
                <button type='button' className='devtools-guard__reload' onClick={() => window.location.reload()}>
                    Reload page
                </button>
            </div>
        </div>
    );
};

export default DevToolsGuard;
