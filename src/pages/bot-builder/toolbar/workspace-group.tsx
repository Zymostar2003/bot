import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { risk_guard, RiskGuardPanel } from '@/components/risk-guard';
import { useStore } from '@/hooks/useStore';
import {
    LabelPairedArrowRotateLeftMdRegularIcon,
    LabelPairedArrowRotateRightMdRegularIcon,
    LabelPairedArrowsRotateMdRegularIcon,
    LabelPairedChartLineMdRegularIcon,
    LabelPairedChartTradingviewMdRegularIcon,
    LabelPairedFloppyDiskMdRegularIcon,
    LabelPairedFolderOpenMdRegularIcon,
    LabelPairedMagnifyingGlassMinusMdRegularIcon,
    LabelPairedMagnifyingGlassPlusMdRegularIcon,
    LabelPairedObjectsAlignLeftMdRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import { rudderStackSendOpenEvent } from '../../../analytics/rudderstack-common-events';
import BotDigitCircles from './bot-digit-circles';
import ToolbarIcon from './toolbar-icon';

const WorkspaceGroup = observer(() => {
    const { dashboard, toolbar, load_modal, save_modal } = useStore();
    const { setPreviewOnPopup, setChartModalVisibility, setTradingViewModalVisibility } = dashboard;
    const { has_redo_stack, has_undo_stack, onResetClick, onSortClick, onUndoClick, onZoomInOutClick } = toolbar;
    const { toggleSaveModal } = save_modal;
    const { toggleLoadModal } = load_modal;
    const { isDesktop } = useDevice();
    const [digits_anchor, setDigitsAnchor] = React.useState<{ top: number; left: number } | null>(null);
    const [guard_anchor, setGuardAnchor] = React.useState<{ top: number; left: number } | null>(null);

    const anchorFor = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return isDesktop ? { top: rect.bottom + 8, left: rect.left } : { top: rect.top, left: rect.right + 8 };
    };
    const toggleGuard = (event: React.MouseEvent<HTMLElement>) =>
        setGuardAnchor(guard_anchor ? null : anchorFor(event.currentTarget));

    // Opens the digit circles beside the button: to its right on the phone's vertical bar,
    // below it on the desktop's horizontal toolbar.
    const toggleDigits = (event: React.MouseEvent<HTMLElement>) => {
        if (digits_anchor) {
            setDigitsAnchor(null);
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        setDigitsAnchor(
            isDesktop ? { top: rect.bottom + 8, left: rect.left } : { top: rect.top, left: rect.right + 8 }
        );
    };

    return (
        <div className='toolbar__wrapper'>
            <div className='toolbar__group toolbar__group-btn' data-testid='dt_toolbar_group_btn'>
                <ToolbarIcon
                    popover_message={localize('Reset')}
                    icon={
                        <span
                            id='db-toolbar__reset-button'
                            className='toolbar__icon'
                            onClick={onResetClick}
                            data-testid='dt_toolbar_reset_button'
                        >
                            <LabelPairedArrowsRotateMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Import')}
                    icon={
                        <span
                            className='toolbar__icon'
                            id='db-toolbar__import-button'
                            data-testid='dt_toolbar_import_button'
                            onClick={() => {
                                setPreviewOnPopup(true);
                                toggleLoadModal();
                                rudderStackSendOpenEvent({
                                    subpage_name: 'bot_builder',
                                    subform_source: 'bot_builder',
                                    subform_name: 'load_strategy',
                                    load_strategy_tab: 'recent',
                                });
                            }}
                        >
                            <LabelPairedFolderOpenMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Save')}
                    icon={
                        <span
                            className='toolbar__icon'
                            id='db-toolbar__save-button'
                            data-testid='dt_toolbar_save_button'
                            onClick={toggleSaveModal}
                        >
                            <LabelPairedFloppyDiskMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Sort blocks')}
                    icon={
                        <span
                            className='toolbar__icon'
                            id='db-toolbar__sort-button'
                            data-testid='dt_toolbar_sort_button'
                            onClick={onSortClick}
                        >
                            <LabelPairedObjectsAlignLeftMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Digit percentages')}
                    icon={
                        <span
                            className={classNames('toolbar__icon bot-digit-circles-toggle', {
                                'bot-digit-circles-toggle--active': !!digits_anchor,
                            })}
                            id='db-toolbar__digits-button'
                            data-testid='dt_toolbar_digits_button'
                            role='button'
                            aria-pressed={!!digits_anchor}
                            aria-label={localize('Digit percentages')}
                            onClick={toggleDigits}
                        >
                            0-9
                        </span>
                    }
                />
                {digits_anchor && <BotDigitCircles anchor={digits_anchor} onClose={() => setDigitsAnchor(null)} />}
                <ToolbarIcon
                    popover_message={localize('Risk guard')}
                    icon={
                        <span
                            className={classNames('toolbar__icon risk-guard-toggle', {
                                'risk-guard-toggle--on': risk_guard.settings.enabled,
                                'risk-guard-toggle--open': !!guard_anchor,
                            })}
                            id='db-toolbar__risk-guard-button'
                            data-testid='dt_toolbar_risk_guard_button'
                            role='button'
                            aria-pressed={!!guard_anchor}
                            aria-label={localize('Risk guard')}
                            onClick={toggleGuard}
                        >
                            <svg width='20' height='20' viewBox='0 0 24 24' aria-hidden='true'>
                                <path d='M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z' fill='currentColor' />
                                <path
                                    d='M8 12l3 3 5-6'
                                    fill='none'
                                    stroke='#fff'
                                    strokeWidth='2'
                                    strokeLinecap='round'
                                    strokeLinejoin='round'
                                />
                            </svg>
                        </span>
                    }
                />
                {guard_anchor && <RiskGuardPanel anchor={guard_anchor} onClose={() => setGuardAnchor(null)} />}
                {isDesktop && (
                    <>
                        <div className='vertical-divider' />
                        <ToolbarIcon
                            popover_message={localize('Charts')}
                            icon={
                                <span
                                    className='toolbar__icon'
                                    id='db-toolbar__charts-button'
                                    onClick={() => setChartModalVisibility()}
                                >
                                    <LabelPairedChartLineMdRegularIcon />
                                </span>
                            }
                        />
                        <ToolbarIcon
                            popover_message={localize('TradingView Chart')}
                            icon={
                                <span
                                    className='toolbar__icon'
                                    id='db-toolbar__tradingview-button'
                                    onClick={() => setTradingViewModalVisibility()}
                                >
                                    <LabelPairedChartTradingviewMdRegularIcon />
                                </span>
                            }
                        />
                    </>
                )}
                <div className='vertical-divider' />
                <ToolbarIcon
                    popover_message={localize('Undo')}
                    icon={
                        <span
                            className={classNames('toolbar__icon undo', {
                                'toolbar__icon--disabled': !has_undo_stack,
                            })}
                            id='db-toolbar__undo-button'
                            data-testid='dt_toolbar_undo_button'
                            onClick={() => onUndoClick(/* redo */ false)}
                        >
                            <LabelPairedArrowRotateLeftMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Redo')}
                    icon={
                        <span
                            className={classNames('toolbar__icon redo', {
                                'toolbar__icon--disabled': !has_redo_stack,
                            })}
                            id='db-toolbar__redo-button'
                            data-testid='dt_toolbar_redo_button'
                            onClick={() => onUndoClick(/* redo */ true)}
                        >
                            <LabelPairedArrowRotateRightMdRegularIcon />
                        </span>
                    }
                />
                <div className='vertical-divider' />
                <ToolbarIcon
                    popover_message={localize('Zoom in')}
                    icon={
                        <span
                            className='toolbar__icon'
                            id='db-toolbar__zoom-in-button'
                            data-testid='dt_toolbar_zoom_in_button'
                            onClick={() => onZoomInOutClick(/* in */ true)}
                        >
                            <LabelPairedMagnifyingGlassPlusMdRegularIcon />
                        </span>
                    }
                />
                <ToolbarIcon
                    popover_message={localize('Zoom out')}
                    icon={
                        <span
                            className='toolbar__icon'
                            id='db-toolbar__zoom-out'
                            data-testid='dt_toolbar_zoom_out_button'
                            onClick={() => onZoomInOutClick(/* in */ false)}
                        >
                            <LabelPairedMagnifyingGlassMinusMdRegularIcon />
                        </span>
                    }
                />
            </div>
        </div>
    );
});

export default WorkspaceGroup;
