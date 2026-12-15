import React from 'react';

/** Line icons for the community chat: 24×24, drawn in the text colour. */

type TIconProps = { size?: number; className?: string };

const Svg = ({ size = 18, className, children }: TIconProps & { children: React.ReactNode }) => (
    <svg
        className={className ? `social-chat-icon ${className}` : 'social-chat-icon'}
        width={size}
        height={size}
        viewBox='0 0 24 24'
        fill='none'
        stroke='currentColor'
        strokeWidth={2}
        strokeLinecap='round'
        strokeLinejoin='round'
        aria-hidden='true'
        focusable='false'
    >
        {children}
    </svg>
);

export const SearchIcon = (p: TIconProps) => (
    <Svg {...p}>
        <circle cx='11' cy='11' r='7' />
        <path d='m20 20-3.5-3.5' />
    </Svg>
);

export const BellIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9' />
        <path d='M10.3 21a1.94 1.94 0 0 0 3.4 0' />
    </Svg>
);

export const BellOffIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M10.3 21a1.94 1.94 0 0 0 3.4 0' />
        <path d='M18.6 13A17.9 17.9 0 0 1 18 8' />
        <path d='M6.3 6.3A5.9 5.9 0 0 0 6 8c0 7-3 9-3 9h14' />
        <path d='M18 8a6 6 0 0 0-9.3-5' />
        <path d='m2 2 20 20' />
    </Svg>
);

export const CloseIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M18 6 6 18M6 6l12 12' />
    </Svg>
);

export const PlusIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M12 5v14M5 12h14' />
    </Svg>
);

export const ReplyIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='m9 17-5-5 5-5' />
        <path d='M20 18v-2a4 4 0 0 0-4-4H4' />
    </Svg>
);

export const CopyIcon = (p: TIconProps) => (
    <Svg {...p}>
        <rect x='9' y='9' width='12' height='12' rx='2' />
        <path d='M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' />
    </Svg>
);

export const EditIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M12 20h9' />
        <path d='M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' />
    </Svg>
);

export const TrashIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6' />
    </Svg>
);

export const PollIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M4 20h16' />
        <path d='M7 16v-5M12 16V6M17 16v-8' />
    </Svg>
);

export const ReceiptIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M5 2v20l2.5-1.5L10 22l2-1.5 2 1.5 2.5-1.5L19 22V2l-2.5 1.5L14 2l-2 1.5L10 2 7.5 3.5Z' />
        <path d='M9 8h6M9 12h6M9 16h3' />
    </Svg>
);

export const ChartIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M3 3v18h18' />
        <path d='m7 15 4-4 3 3 6-6' />
    </Svg>
);

export const RiseIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='m3 17 6-6 4 4 8-8' />
        <path d='M15 7h6v6' />
    </Svg>
);

export const FallIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='m3 7 6 6 4-4 8 8' />
        <path d='M15 17h6v-6' />
    </Svg>
);

export const TrophyIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0Z' />
        <path d='M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3' />
    </Svg>
);

export const CheckIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M20 6 9 17l-5-5' />
    </Svg>
);

export const ClockIcon = (p: TIconProps) => (
    <Svg {...p}>
        <circle cx='12' cy='12' r='9' />
        <path d='M12 7v5l3 2' />
    </Svg>
);

export const FlameIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M12 22a7 7 0 0 0 7-7c0-4-3-6-4-9-1 2-2 3-3.5 3.5C11 7 10.5 4.5 9 2 8 6 5 9 5 15a7 7 0 0 0 7 7Z' />
    </Svg>
);

export const ArrowDownIcon = (p: TIconProps) => (
    <Svg {...p}>
        <path d='M12 5v14M19 12l-7 7-7-7' />
    </Svg>
);
