import { useEffect, useRef, useState } from 'react';
import { isNetworkRefreshBlocked } from '@/utils/network-recovery';
import { localize } from '@deriv-com/translations';
import './pull-to-refresh.scss';

/** How far (px) the finger must travel down before letting go refreshes the page. */
export const PULL_THRESHOLD = 90;
const MAX_PULL = 140;

// Areas where a downward drag means something else: the Blockly workspace, charts, text fields, dialogs.
const IGNORE_SELECTOR =
    '.injectionDiv, .blocklySvg, canvas, .smartcharts, input, textarea, select, [contenteditable="true"], .dc-modal, [data-no-pull-refresh]';

/** Whether something under the finger is scrolled away from its top: then the drag scrolls it back instead. */
const isScrolledDown = (target: Element | null) => {
    for (let el = target; el && el !== document.documentElement; el = el.parentElement) {
        if (el.scrollTop > 0) return true;
    }
    return false;
};

export const canStartPull = (target: EventTarget | null) => {
    const element = target instanceof Element ? target : null;
    if (!element) return false;
    if (element.closest(IGNORE_SELECTOR)) return false;
    return !isScrolledDown(element);
};

type TPhase = 'idle' | 'pulling' | 'ready' | 'refreshing' | 'blocked';

/** Slide a finger down from the top of any tab to refresh the page, as in a phone browser. */
const PullToRefresh = ({ reload = () => window.location.reload() }: { reload?: () => void }) => {
    const [pull, setPull] = useState(0);
    const [phase, setPhase] = useState<TPhase>('idle');
    const start = useRef<{ x: number; y: number } | null>(null);
    const distance = useRef(0);

    useEffect(() => {
        let blocked_timer: ReturnType<typeof setTimeout> | undefined;
        const reset = () => {
            start.current = null;
            distance.current = 0;
            setPull(0);
        };
        const onStart = (event: TouchEvent) => {
            if (event.touches.length !== 1 || !canStartPull(event.target)) {
                start.current = null;
                return;
            }
            start.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        };
        const onMove = (event: TouchEvent) => {
            if (!start.current || event.touches.length !== 1) return;
            const dy = event.touches[0].clientY - start.current.y;
            const dx = event.touches[0].clientX - start.current.x;
            // Sideways swipes (tab bar, sliders) and upward drags are not a pull.
            if (dy <= 0 || Math.abs(dx) > dy) {
                if (distance.current) reset();
                return;
            }
            const eased = Math.min(MAX_PULL, dy * 0.6);
            distance.current = eased;
            setPull(eased);
            setPhase(eased >= PULL_THRESHOLD ? 'ready' : 'pulling');
        };
        const onEnd = () => {
            if (!start.current) return;
            const pulled = distance.current;
            reset();
            if (pulled < PULL_THRESHOLD) {
                setPhase('idle');
                return;
            }
            // Refreshing would stop a running bot: say so instead.
            if (isNetworkRefreshBlocked()) {
                setPhase('blocked');
                clearTimeout(blocked_timer);
                blocked_timer = setTimeout(() => setPhase('idle'), 2500);
                return;
            }
            setPhase('refreshing');
            reload();
        };
        document.addEventListener('touchstart', onStart, { passive: true });
        document.addEventListener('touchmove', onMove, { passive: true });
        document.addEventListener('touchend', onEnd);
        document.addEventListener('touchcancel', reset);
        return () => {
            clearTimeout(blocked_timer);
            document.removeEventListener('touchstart', onStart);
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onEnd);
            document.removeEventListener('touchcancel', reset);
        };
    }, [reload]);

    if (phase === 'idle' && !pull) return null;
    const label = {
        idle: '',
        pulling: localize('Pull down to refresh'),
        ready: localize('Release to refresh'),
        refreshing: localize('Refreshing…'),
        blocked: localize('Stop the bot first to refresh the page'),
    }[phase];
    const offset = phase === 'refreshing' || phase === 'blocked' ? PULL_THRESHOLD : pull;
    return (
        <div
            className={`pull-to-refresh pull-to-refresh--${phase}`}
            style={{ transform: `translate(-50%, ${offset - 56}px)` }}
            role='status'
            aria-live='polite'
        >
            <span
                className='pull-to-refresh__icon'
                style={{ transform: `rotate(${Math.round((offset / PULL_THRESHOLD) * 270)}deg)` }}
                aria-hidden='true'
            >
                ⟳
            </span>
            {label && <span className='pull-to-refresh__label'>{label}</span>}
        </div>
    );
};

export default PullToRefresh;
