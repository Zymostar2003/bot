import React from 'react';
import AppIcon, { TAppIconName } from './app-icon';

// Renders text that may contain emoji (e.g. scanner reasons built as strings) with each known
// emoji swapped for an SVG icon. Unknown emoji are dropped, so no platform emoji ever shows.
type TIconSpec = { name: TAppIconName; color?: string };

const EMOJI_ICONS: Record<string, TIconSpec> = {
    '⚠': { name: 'warning', color: 'var(--status-warning)' },
    '✅': { name: 'check-circle', color: 'var(--status-success)' },
    '❌': { name: 'x-circle', color: 'var(--status-danger)' },
    '⛔': { name: 'ban', color: 'var(--status-danger)' },
    '🔥': { name: 'flame', color: 'var(--status-warning)' },
    '📊': { name: 'bar-chart' },
    '📈': { name: 'trend-up', color: 'var(--status-success)' },
    '📉': { name: 'trend-down', color: 'var(--status-danger)' },
    '🎯': { name: 'target' },
    '⏳': { name: 'hourglass' },
    '⏱': { name: 'timer' },
    '⚡': { name: 'bolt', color: 'var(--status-warning)' },
    '🔒': { name: 'lock' },
    '🟢': { name: 'dot', color: 'var(--status-success)' },
    '🔴': { name: 'dot', color: 'var(--status-danger)' },
    '🟠': { name: 'dot', color: 'var(--status-warning)' },
    '🟡': { name: 'dot', color: 'var(--status-warning)' },
    '🔼': { name: 'arrow-up-circle' },
    '⬆': { name: 'arrow-up-circle' },
    '🔽': { name: 'arrow-down-circle' },
    '⬇': { name: 'arrow-down-circle' },
    '🔢': { name: 'hash' },
    '📋': { name: 'clipboard' },
    '💰': { name: 'coins' },
    '📱': { name: 'phone' },
    '🚀': { name: 'rocket' },
    '🤖': { name: 'bot' },
    '🛡': { name: 'shield' },
    '👁': { name: 'eye' },
    '📡': { name: 'radio' },
    '⏹': { name: 'stop' },
    '▶': { name: 'play' },
    '💬': { name: 'chat' },
    '✈': { name: 'send' },
    '⚙': { name: 'settings' },
    '🤝': { name: 'users' },
    '🧮': { name: 'calculator' },
    '🔍': { name: 'search' },
    '🌡': { name: 'thermometer' },
    '🧠': { name: 'lightbulb' },
    '❄': { name: 'snowflake', color: 'var(--status-info)' },
    '💥': { name: 'burst' },
    '↩': { name: 'undo' },
    '🔊': { name: 'sound-on' },
    '🔇': { name: 'sound-off' },
};

// Pictographic emoji plus the symbol characters above that phones draw as emoji. The optional
// U+FE0F variation selector and one following space go with them (the icon has its own margin).
const EMOJI_RE = /(\p{Extended_Pictographic}|[⚠⏹▶⬆⬇↩✈⚙❄⏳⏱⛔])\uFE0F? ?/gu;

export const getEmojiIcon = (emoji: string): TIconSpec | undefined => EMOJI_ICONS[emoji.replace(/\uFE0F/g, '')];

type TIconTextProps = { text: string; className?: string };

const IconText = ({ text, className }: TIconTextProps) => {
    const parts: React.ReactNode[] = [];
    let last = 0;
    for (const match of text.matchAll(EMOJI_RE)) {
        const index = match.index ?? 0;
        if (index > last) parts.push(text.slice(last, index));
        const spec = getEmojiIcon(match[1]);
        if (spec) parts.push(<AppIcon key={index} name={spec.name} color={spec.color} className='icon-text__icon' />);
        last = index + match[0].length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return <span className={className}>{parts}</span>;
};

export default IconText;
