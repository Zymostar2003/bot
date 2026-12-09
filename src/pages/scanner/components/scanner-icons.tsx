import React from 'react';

// Line icons for the Scanner (24px grid, 2px stroke, currentColor) so they follow the
// theme and each tab's accent colour instead of rendering as platform emoji.
type TIconProps = { size?: number; className?: string };

const Svg = ({ size = 16, className, children }: TIconProps & { children: React.ReactNode }) => (
    <svg
        width={size}
        height={size}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth={2}
        strokeLinecap='round'
        strokeLinejoin='round'
        className={className}
        aria-hidden='true'
        focusable='false'
    >
        {children}
    </svg>
);

// Four squares: every contract type.
export const IconAll = (props: TIconProps) => (
    <Svg {...props}>
        <rect x='3' y='3' width='7' height='7' rx='1.5' />
        <rect x='14' y='3' width='7' height='7' rx='1.5' />
        <rect x='3' y='14' width='7' height='7' rx='1.5' />
        <rect x='14' y='14' width='7' height='7' rx='1.5' />
    </Svg>
);

// Hash: digit parity.
export const IconEvenOdd = (props: TIconProps) => (
    <Svg {...props}>
        <line x1='4' y1='9' x2='20' y2='9' />
        <line x1='4' y1='15' x2='20' y2='15' />
        <line x1='10' y1='3' x2='8' y2='21' />
        <line x1='16' y1='3' x2='14' y2='21' />
    </Svg>
);

// Up and down arrows: over/under a barrier digit.
export const IconOverUnder = (props: TIconProps) => (
    <Svg {...props}>
        <path d='M7 20V4' />
        <path d='M3 8l4-4 4 4' />
        <path d='M17 4v16' />
        <path d='M13 16l4 4 4-4' />
    </Svg>
);

// Trend line: rise/fall.
export const IconRiseFall = (props: TIconProps) => (
    <Svg {...props}>
        <path d='M3 17l6-6 4 4 8-8' />
        <path d='M15 7h6v6' />
    </Svg>
);

// Target: match/differ an exact digit.
export const IconMatchDiffer = (props: TIconProps) => (
    <Svg {...props}>
        <circle cx='12' cy='12' r='9' />
        <circle cx='12' cy='12' r='5' />
        <circle cx='12' cy='12' r='1' />
    </Svg>
);

export const IconBolt = (props: TIconProps) => (
    <Svg {...props}>
        <path d='M13 2L4 14h7l-1 8 9-12h-7l1-8z' />
    </Svg>
);

export const IconStop = (props: TIconProps) => (
    <Svg {...props}>
        <rect x='6' y='6' width='12' height='12' rx='2' />
    </Svg>
);

export const IconCrosshair = (props: TIconProps) => (
    <Svg {...props}>
        <circle cx='12' cy='12' r='8' />
        <line x1='12' y1='2' x2='12' y2='6' />
        <line x1='12' y1='18' x2='12' y2='22' />
        <line x1='2' y1='12' x2='6' y2='12' />
        <line x1='18' y1='12' x2='22' y2='12' />
    </Svg>
);

export const IconSoundOn = (props: TIconProps) => (
    <Svg {...props}>
        <path d='M11 5L6 9H3v6h3l5 4V5z' />
        <path d='M15.5 8.5a5 5 0 010 7' />
        <path d='M18.5 5.5a9 9 0 010 13' />
    </Svg>
);

export const IconSoundOff = (props: TIconProps) => (
    <Svg {...props}>
        <path d='M11 5L6 9H3v6h3l5 4V5z' />
        <line x1='22' y1='9' x2='16' y2='15' />
        <line x1='16' y1='9' x2='22' y2='15' />
    </Svg>
);
