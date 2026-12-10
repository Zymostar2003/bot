import React from 'react';
import './app-icon.scss';

// App-wide SVG line icons (24px grid, 2px stroke, currentColor) used in place of emoji so
// icons look the same on every platform and follow the theme and surrounding text colour.
// Sized in em by default, so an icon dropped into a line of text matches that text.

const ICONS = {
    all: (
        <>
            <rect x='3' y='3' width='7' height='7' rx='1.5' />
            <rect x='14' y='3' width='7' height='7' rx='1.5' />
            <rect x='3' y='14' width='7' height='7' rx='1.5' />
            <rect x='14' y='14' width='7' height='7' rx='1.5' />
        </>
    ),
    hash: (
        <>
            <line x1='4' y1='9' x2='20' y2='9' />
            <line x1='4' y1='15' x2='20' y2='15' />
            <line x1='10' y1='3' x2='8' y2='21' />
            <line x1='16' y1='3' x2='14' y2='21' />
        </>
    ),
    'arrows-up-down': (
        <>
            <path d='M7 20V4' />
            <path d='M3 8l4-4 4 4' />
            <path d='M17 4v16' />
            <path d='M13 16l4 4 4-4' />
        </>
    ),
    'trend-up': (
        <>
            <path d='M3 17l6-6 4 4 8-8' />
            <path d='M15 7h6v6' />
        </>
    ),
    'trend-down': (
        <>
            <path d='M3 7l6 6 4-4 8 8' />
            <path d='M15 17h6v-6' />
        </>
    ),
    target: (
        <>
            <circle cx='12' cy='12' r='9' />
            <circle cx='12' cy='12' r='5' />
            <circle cx='12' cy='12' r='1' />
        </>
    ),
    crosshair: (
        <>
            <circle cx='12' cy='12' r='8' />
            <line x1='12' y1='2' x2='12' y2='6' />
            <line x1='12' y1='18' x2='12' y2='22' />
            <line x1='2' y1='12' x2='6' y2='12' />
            <line x1='18' y1='12' x2='22' y2='12' />
        </>
    ),
    bolt: <path d='M13 2L4 14h7l-1 8 9-12h-7l1-8z' />,
    stop: <rect x='6' y='6' width='12' height='12' rx='2' />,
    play: <path d='M7 4.5v15a1 1 0 001.5.86l12-7.5a1 1 0 000-1.72l-12-7.5A1 1 0 007 4.5z' />,
    'sound-on': (
        <>
            <path d='M11 5L6 9H3v6h3l5 4V5z' />
            <path d='M15.5 8.5a5 5 0 010 7' />
            <path d='M18.5 5.5a9 9 0 010 13' />
        </>
    ),
    'sound-off': (
        <>
            <path d='M11 5L6 9H3v6h3l5 4V5z' />
            <line x1='22' y1='9' x2='16' y2='15' />
            <line x1='16' y1='9' x2='22' y2='15' />
        </>
    ),
    warning: (
        <>
            <path d='M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z' />
            <line x1='12' y1='9' x2='12' y2='13' />
            <line x1='12' y1='17' x2='12.01' y2='17' />
        </>
    ),
    'check-circle': (
        <>
            <circle cx='12' cy='12' r='9' />
            <path d='M8 12.5l2.7 2.7L16 9.8' />
        </>
    ),
    'x-circle': (
        <>
            <circle cx='12' cy='12' r='9' />
            <path d='M15 9l-6 6' />
            <path d='M9 9l6 6' />
        </>
    ),
    ban: (
        <>
            <circle cx='12' cy='12' r='9' />
            <line x1='5.6' y1='5.6' x2='18.4' y2='18.4' />
        </>
    ),
    flame: (
        <path d='M12 22c4 0 7-2.7 7-6.8 0-3.7-2.6-6.3-4.3-8.4-.5 2.3-1.7 3.7-3.2 4.2.4-3.1-.9-6.3-3.5-9-.3 3.8-4 6.4-4 11.2C4 19.3 8 22 12 22z' />
    ),
    'bar-chart': (
        <>
            <line x1='3' y1='21' x2='21' y2='21' />
            <rect x='5' y='11' width='3' height='7' rx='0.5' />
            <rect x='10.5' y='6' width='3' height='12' rx='0.5' />
            <rect x='16' y='9' width='3' height='9' rx='0.5' />
        </>
    ),
    hourglass: (
        <>
            <path d='M6 2h12' />
            <path d='M6 22h12' />
            <path d='M7 2v3.5a5 5 0 002.2 4.1L12 12l2.8-2.4A5 5 0 0017 5.5V2' />
            <path d='M7 22v-3.5a5 5 0 012.2-4.1L12 12l2.8 2.4a5 5 0 012.2 4.1V22' />
        </>
    ),
    timer: (
        <>
            <circle cx='12' cy='13' r='8' />
            <path d='M12 9v4l2.5 2' />
            <path d='M10 2h4' />
        </>
    ),
    lock: (
        <>
            <rect x='4' y='11' width='16' height='10' rx='2' />
            <path d='M8 11V7a4 4 0 018 0v4' />
        </>
    ),
    'arrow-up-circle': (
        <>
            <circle cx='12' cy='12' r='9' />
            <path d='M8 12l4-4 4 4' />
            <line x1='12' y1='8' x2='12' y2='16' />
        </>
    ),
    'arrow-down-circle': (
        <>
            <circle cx='12' cy='12' r='9' />
            <path d='M8 12l4 4 4-4' />
            <line x1='12' y1='8' x2='12' y2='16' />
        </>
    ),
    undo: (
        <>
            <path d='M9 14L4 9l5-5' />
            <path d='M4 9h10.5a5.5 5.5 0 010 11H11' />
        </>
    ),
    clipboard: (
        <>
            <rect x='5' y='4' width='14' height='18' rx='2' />
            <rect x='9' y='2' width='6' height='4' rx='1' />
            <line x1='9' y1='11' x2='15' y2='11' />
            <line x1='9' y1='15' x2='15' y2='15' />
        </>
    ),
    coins: (
        <>
            <ellipse cx='12' cy='6' rx='7' ry='3' />
            <path d='M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6' />
            <path d='M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6' />
        </>
    ),
    phone: (
        <>
            <rect x='6' y='2' width='12' height='20' rx='2.5' />
            <line x1='11' y1='18' x2='13' y2='18' />
        </>
    ),
    rocket: (
        <>
            <path d='M12 15l-3-3c1.5-4.5 4.8-8 10-9 .1 5.3-3.5 8.6-7 12z' />
            <path d='M9 12H5l2.5-4H11' />
            <path d='M12 15v4l4-2.5V13' />
            <path d='M6.5 16.5c-1.5.5-2.5 2.5-2.5 3.5 1 0 3-1 3.5-2.5' />
        </>
    ),
    bot: (
        <>
            <rect x='4' y='8' width='16' height='12' rx='3' />
            <path d='M12 4v4' />
            <circle cx='12' cy='3' r='1' />
            <line x1='9' y1='13' x2='9' y2='15' />
            <line x1='15' y1='13' x2='15' y2='15' />
            <path d='M2 13v2' />
            <path d='M22 13v2' />
        </>
    ),
    shield: <path d='M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10z' />,
    eye: (
        <>
            <path d='M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z' />
            <circle cx='12' cy='12' r='3' />
        </>
    ),
    radio: (
        <>
            <circle cx='12' cy='12' r='2' />
            <path d='M16.2 7.8a6 6 0 010 8.4' />
            <path d='M7.8 16.2a6 6 0 010-8.4' />
            <path d='M19 5a10 10 0 010 14' />
            <path d='M5 19A10 10 0 015 5' />
        </>
    ),
    chat: <path d='M21 12a8 8 0 01-11.8 7L3 21l2-5.6A8 8 0 1121 12z' />,
    send: (
        <>
            <path d='M22 2L11 13' />
            <path d='M22 2l-7 20-4-9-9-4 20-7z' />
        </>
    ),
    settings: (
        <>
            <line x1='4' y1='6' x2='20' y2='6' />
            <line x1='4' y1='12' x2='20' y2='12' />
            <line x1='4' y1='18' x2='20' y2='18' />
            <line x1='9' y1='3.5' x2='9' y2='8.5' />
            <line x1='15' y1='9.5' x2='15' y2='14.5' />
            <line x1='8' y1='15.5' x2='8' y2='20.5' />
        </>
    ),
    users: (
        <>
            <circle cx='9' cy='8' r='3.5' />
            <path d='M2.5 20a6.5 6.5 0 0113 0' />
            <path d='M16 4.6a3.5 3.5 0 010 6.8' />
            <path d='M18 14a6.5 6.5 0 013.5 6' />
        </>
    ),
    calculator: (
        <>
            <rect x='5' y='2' width='14' height='20' rx='2' />
            <rect x='8' y='5' width='8' height='4' rx='0.5' />
            <line x1='8.5' y1='13' x2='8.51' y2='13' />
            <line x1='12' y1='13' x2='12.01' y2='13' />
            <line x1='15.5' y1='13' x2='15.51' y2='13' />
            <line x1='8.5' y1='17' x2='8.51' y2='17' />
            <line x1='12' y1='17' x2='12.01' y2='17' />
            <line x1='15.5' y1='17' x2='15.51' y2='17' />
        </>
    ),
    search: (
        <>
            <circle cx='11' cy='11' r='7' />
            <line x1='21' y1='21' x2='16' y2='16' />
        </>
    ),
    thermometer: (
        <>
            <path d='M14 14.8V4.5a2 2 0 00-4 0v10.3a4 4 0 104 0z' />
            <line x1='12' y1='11' x2='12' y2='17' />
        </>
    ),
    lightbulb: (
        <>
            <path d='M9 18h6' />
            <path d='M10 22h4' />
            <path d='M12 2a7 7 0 00-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0012 2z' />
        </>
    ),
    snowflake: (
        <>
            <line x1='12' y1='2' x2='12' y2='22' />
            <line x1='3.3' y1='7' x2='20.7' y2='17' />
            <line x1='3.3' y1='17' x2='20.7' y2='7' />
            <path d='M9 4l3 2 3-2' />
            <path d='M9 20l3-2 3 2' />
        </>
    ),
    burst: <path d='M12 2l2.2 5.6L20 6l-2.6 5.4L22 15l-5.8.8L15 22l-3-4.6L9 22l-1.2-6.2L2 15l4.6-3.6L4 6l5.8 1.6z' />,
    dot: <circle cx='12' cy='12' r='6' fill='currentColor' stroke='none' />,
} as const;

export type TAppIconName = keyof typeof ICONS;

type TAppIconProps = {
    name: TAppIconName;
    size?: number | string;
    className?: string;
    color?: string;
    title?: string;
};

const AppIcon = ({ name, size = '1em', className, color, title }: TAppIconProps) => (
    <svg
        width={size}
        height={size}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth={2}
        strokeLinecap='round'
        strokeLinejoin='round'
        className={className ? `app-icon ${className}` : 'app-icon'}
        style={color ? { color } : undefined}
        role={title ? 'img' : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        focusable='false'
    >
        {ICONS[name]}
    </svg>
);

export default AppIcon;
