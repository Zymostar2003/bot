import React, { lazy, Suspense, useEffect, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useLocation, useNavigate } from 'react-router-dom';
import FloatingRunBot from '@/components/floating-run-bot';
import ChunkLoader from '@/components/loader/chunk-loader';
import { generateOAuthURL } from '@/components/shared';
import DesktopWrapper from '@/components/shared_ui/desktop-wrapper';
import Dialog from '@/components/shared_ui/dialog';
import MobileWrapper from '@/components/shared_ui/mobile-wrapper';
import Tabs from '@/components/shared_ui/tabs/tabs';
import TradingViewModal from '@/components/trading-view-chart/trading-view-modal';
import { DBOT_TABS, TAB_IDS } from '@/constants/bot-contents';
import { api_base, updateWorkspaceName } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { useOauth2 } from '@/hooks/auth/useOauth2';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import useTMB from '@/hooks/useTMB';
import { handleOidcAuthFailure } from '@/utils/auth-utils';
import {
    LabelPairedAndroidCaptionIcon,
    LabelPairedArrowUpArrowDownCaptionRegularIcon,
    LabelPairedChartLineCaptionRegularIcon,
    LabelPairedChartTradingviewCaptionRegularIcon,
    LabelPairedGaugeMaxCaptionRegularIcon,
    LabelPairedGearCaptionRegularIcon,
    LabelPairedGrid2CaptionRegularIcon,
    LabelPairedLightbulbCaptionRegularIcon,
    LabelPairedObjectsColumnCaptionRegularIcon,
    LabelPairedPercentCaptionRegularIcon,
    LabelPairedPuzzlePieceTwoCaptionBoldIcon,
    LabelPairedSearchCaptionRegularIcon,
    LabelPairedShieldCheckCaptionRegularIcon,
    LabelPairedSignalCaptionRegularIcon,
    LabelPairedSlidersCaptionRegularIcon,
    LabelPairedUsersCaptionRegularIcon,
} from '@deriv/quill-icons/LabelPaired';
import { LegacyGuide1pxIcon } from '@deriv/quill-icons/Legacy';
import { requestOidcAuthentication } from '@deriv-com/auth-client';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import RunPanel from '../../components/run-panel';
import ChartModal from '../chart/chart-modal';
import Dashboard from '../dashboard';
import RunStrategy from '../dashboard/run-strategy';
import './main.scss';

const DeltaprimeBots = lazy(() => import('../deltaprime-bots'));
const ChartWrapper = lazy(() => import('../chart/chart-wrapper'));
const Tutorial = lazy(() => import('../tutorials'));
const TradingView = lazy(() => import('../tradingview'));
const SignalEngine = lazy(() => import('../signal-engine'));
const SmartAnalysis = lazy(() => import('../smart-analysis'));
const Scanner = lazy(() => import('../scanner'));
const TradeSetup = lazy(() => import('../trade-setup'));
const DigitPsychology = lazy(() => import('../digit-psychology'));
const Tools = lazy(() => import('../tools'));
const Agent = lazy(() => import('../agent'));
const CopyTrading = lazy(() => import('../copy-trading'));
const AnalysisTool = lazy(() => import('../analysis-tool'));
const ManualTrader = lazy(() => import('../manual-trader'));
const RiskCalculator = lazy(() => import('../risk-calculator'));

const AppWrapper = observer(() => {
    const { connectionStatus } = useApiBase();
    const { dashboard, load_modal, run_panel, quick_strategy, summary_card } = useStore();
    const {
        active_tab,
        active_tour,
        is_chart_modal_visible,
        is_trading_view_modal_visible,
        setActiveTab,
        setWebSocketState,
        setActiveTour,
        setTourDialogVisibility,
    } = dashboard;
    const { dashboard_strategies } = load_modal;
    const {
        is_dialog_open,
        is_drawer_open,
        dialog_options,
        onCancelButtonClick,
        onCloseDialog,
        onOkButtonClick,
        stopBot,
    } = run_panel;
    const { is_open } = quick_strategy;
    const { cancel_button_text, ok_button_text, title, message, dismissable, is_closed_on_cancel } = dialog_options as {
        cancel_button_text?: string;
        ok_button_text?: string;
        title?: string;
        message?: string;
        dismissable?: boolean;
        is_closed_on_cancel?: boolean;
    };
    const { clear } = summary_card;
    const { DASHBOARD, BOT_BUILDER } = DBOT_TABS;
    const init_render = React.useRef(true);
    const hash = [
        'dashboard',
        'bot_builder',
        'deltaprime_bots',
        'chart',
        'tutorial',
        'tradingview',
        'signal_engine',
        'smart_analysis',
        'scanner',
        'trade_setup',
        'digit_psychology',
        'tools',
        'agent',
        'copy_trading',
        'analysis_tool',
        'manual_trader',
        'risk_calculator',
    ];
    const { isDesktop } = useDevice();
    const location = useLocation();
    const navigate = useNavigate();
    const [left_tab_shadow, setLeftTabShadow] = useState<boolean>(false);
    const [right_tab_shadow, setRightTabShadow] = useState<boolean>(false);

    // On desktop the tab bar wraps onto more rows and the Run strip sits under it, so it is
    // taller than the single 4.9rem row that fixed offsets (Bot Builder's top, the run panel's
    // top, --tab-content-height, ...) were written for. Publish the extra height so those
    // offsets can follow the real header.
    useEffect(() => {
        const root = document.documentElement;
        const header = document.querySelector<HTMLElement>('.dc-tabs__list--header--main__tabs');
        if (!isDesktop || !header || typeof ResizeObserver === 'undefined') {
            root.style.removeProperty('--main-tabs-extra-height');
            return undefined;
        }
        const SINGLE_ROW_HEIGHT = 49;
        const observer = new ResizeObserver(() => {
            const extra = Math.max(0, Math.round(header.getBoundingClientRect().height) - SINGLE_ROW_HEIGHT);
            root.style.setProperty('--main-tabs-extra-height', `${extra}px`);
        });
        observer.observe(header);
        return () => {
            observer.disconnect();
            root.style.removeProperty('--main-tabs-extra-height');
        };
    }, [isDesktop]);

    let tab_value: number | string = active_tab;
    const GetHashedValue = (tab: number) => {
        tab_value = location.hash?.split('#')[1];
        if (!tab_value) return tab;
        return Number(hash.indexOf(String(tab_value)));
    };
    const active_hash_tab = GetHashedValue(active_tab);

    const { onRenderTMBCheck, isTmbEnabled } = useTMB();

    React.useEffect(() => {
        const el_dashboard = document.getElementById('id-dbot-dashboard');
        const el_last_tab = document.getElementById('id-risk-calculator');

        const observer_dashboard = new window.IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setLeftTabShadow(false);
                    return;
                }
                setLeftTabShadow(true);
            },
            {
                root: null,
                threshold: 0.5, // set offset 0.1 means trigger if atleast 10% of element in viewport
            }
        );

        const observer_last_tab = new window.IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setRightTabShadow(false);
                    return;
                }
                setRightTabShadow(true);
            },
            {
                root: null,
                threshold: 0.5, // set offset 0.1 means trigger if atleast 10% of element in viewport
            }
        );
        if (el_dashboard) observer_dashboard.observe(el_dashboard);
        if (el_last_tab) observer_last_tab.observe(el_last_tab);

        // No dependency array previously meant this ran on every re-render (this component
        // re-renders often — it's mobx observer()-wrapped) without ever disconnecting the
        // prior pair of observers, so they accumulated for the lifetime of the session: dozens
        // of stale observers all still firing setLeftTabShadow/setRightTabShadow from old DOM
        // references, racing each other. That's consistent with layout that "sometimes" looks
        // right and "sometimes" doesn't — it gets worse the longer the session runs, not on a
        // fixed trigger. Mount-once + disconnect-on-unmount instead.
        return () => {
            observer_dashboard.disconnect();
            observer_last_tab.disconnect();
        };
    }, []);

    React.useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            const is_bot_running = document.getElementById('db-animation__stop-button') !== null;
            if (is_bot_running) {
                clear();
                stopBot();
                api_base.setIsRunning(false);
                setWebSocketState(false);
            }
        }
    }, [clear, connectionStatus, setWebSocketState, stopBot]);

    // Update tab shadows height to match bot builder height
    const updateTabShadowsHeight = () => {
        const botBuilderEl = document.getElementById('id-bot-builder');
        const leftShadow = document.querySelector('.tabs-shadow--left') as HTMLElement;
        const rightShadow = document.querySelector('.tabs-shadow--right') as HTMLElement;

        if (botBuilderEl && leftShadow && rightShadow) {
            const height = botBuilderEl.offsetHeight;
            leftShadow.style.height = `${height}px`;
            rightShadow.style.height = `${height}px`;
        }
    };

    React.useEffect(() => {
        // Run on mount and when active tab changes
        updateTabShadowsHeight();

        if (is_open) {
            setTourDialogVisibility(false);
        }

        if (init_render.current) {
            setActiveTab(Number(active_hash_tab));
            if (!isDesktop) handleTabChange(Number(active_hash_tab));
            init_render.current = false;
        } else {
            navigate({ search: window.location.search, hash: `#${hash[active_tab] || hash[0]}` });
        }
        if (active_tour !== '') {
            setActiveTour('');
        }

        // Prevent scrolling when tutorial tab is active (only on mobile)
        const mainElement = document.querySelector('.main__container');
        if (active_tab === DBOT_TABS.TUTORIAL && !isDesktop) {
            document.body.style.overflow = 'hidden';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.add('no-scroll');
            }
        } else {
            document.body.style.overflow = '';
            if (mainElement instanceof HTMLElement) {
                mainElement.classList.remove('no-scroll');
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab]);

    React.useEffect(() => {
        const trashcan_init_id = setTimeout(() => {
            // derivWorkspace is set on the global Blockly by DBot at runtime; Blockly's own types don't know it.
            const trashcan = (
                window.Blockly as unknown as {
                    derivWorkspace?: { trashcan?: { setTrashcanPosition: (x: number, y: number) => void } };
                }
            )?.derivWorkspace?.trashcan;
            if (active_tab === BOT_BUILDER && trashcan) {
                const trashcanY = window.innerHeight - 250;
                let trashcanX;
                if (is_drawer_open) {
                    trashcanX = isDbotRTL() ? 380 : window.innerWidth - 460;
                } else {
                    trashcanX = isDbotRTL() ? 20 : window.innerWidth - 100;
                }
                trashcan.setTrashcanPosition(trashcanX, trashcanY);
            }
        }, 100);

        return () => {
            clearTimeout(trashcan_init_id); // Clear the timeout on unmount
        };
        //eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab, is_drawer_open]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        if (dashboard_strategies.length > 0) {
            // Needed to pass this to the Callback Queue as on tab changes
            // document title getting override by 'Bot | Deriv' only
            timer = setTimeout(() => {
                updateWorkspaceName();
            });
        }
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [dashboard_strategies, active_tab]);

    const handleTabChange = React.useCallback(
        (tab_index: number) => {
            setActiveTab(tab_index);
            const el_id = TAB_IDS[tab_index];
            if (el_id) {
                const el_tab = document.getElementById(el_id);
                setTimeout(() => {
                    el_tab?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
                }, 10);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [active_tab]
    );

    useOauth2();
    // useOauth2() has never returned isOAuth2Enabled, so this was always undefined and the legacy
    // login below is what has always run. Kept explicit so the behaviour doesn't change silently.
    const isOAuth2Enabled = false;
    const handleLoginGeneration = async () => {
        if (!isOAuth2Enabled) {
            window.location.replace(generateOAuthURL());
        } else {
            const getQueryParams = new URLSearchParams(window.location.search);
            const currency = getQueryParams.get('account') ?? '';
            const query_param_currency = currency || sessionStorage.getItem('query_param_currency') || 'USD';

            try {
                // First, explicitly wait for TMB status to be determined
                const tmbEnabled = await isTmbEnabled();
                // Now use the result of the explicit check
                if (tmbEnabled) {
                    await onRenderTMBCheck();
                } else {
                    try {
                        await requestOidcAuthentication({
                            redirectCallbackUri: `${window.location.origin}/callback`,
                            ...(query_param_currency
                                ? {
                                      state: {
                                          account: query_param_currency,
                                      },
                                  }
                                : {}),
                        });
                    } catch (err) {
                        handleOidcAuthFailure(err);
                    }
                }
            } catch (error) {
                // eslint-disable-next-line no-console
                console.error(error);
            }
        }
    };
    return (
        <React.Fragment>
            <div className='main'>
                <div
                    className={classNames('main__container', {
                        'main__container--active': active_tour && active_tab === DASHBOARD && !isDesktop,
                    })}
                >
                    <div>
                        {!isDesktop && left_tab_shadow && <span className='tabs-shadow tabs-shadow--left' />}{' '}
                        <Tabs
                            active_index={active_tab}
                            className='main__tabs'
                            onTabItemClick={handleTabChange}
                            top
                            list_footer={
                                isDesktop && (
                                    <div className='main__run-bar'>
                                        <RunStrategy />
                                    </div>
                                )
                            }
                        >
                            <div
                                label={
                                    <>
                                        <LabelPairedObjectsColumnCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-dashboard)'
                                        />
                                        <Localize i18n_default_text='Dashboard' />
                                    </>
                                }
                                id='id-dbot-dashboard'
                            >
                                <Dashboard handleTabChange={handleTabChange} />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPuzzlePieceTwoCaptionBoldIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-bot-builder)'
                                        />
                                        <Localize i18n_default_text='Bot Builder' />
                                    </>
                                }
                                id='id-bot-builder'
                            />
                            <div
                                label={
                                    <>
                                        <LabelPairedGrid2CaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-deltaprime-bots)'
                                        />
                                        <Localize i18n_default_text='Deltaprime Bots' />
                                    </>
                                }
                                id='id-deltaprime-bots'
                            >
                                <Suspense fallback={<ChunkLoader message={localize('Please wait, loading bots...')} />}>
                                    <DeltaprimeBots />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-charts)'
                                        />
                                        <Localize i18n_default_text='Charts' />
                                    </>
                                }
                                id={
                                    is_chart_modal_visible || is_trading_view_modal_visible
                                        ? 'id-charts--disabled'
                                        : 'id-charts'
                                }
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading chart...')} />}
                                >
                                    <ChartWrapper show_digits_stats={false} />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LegacyGuide1pxIcon
                                            height='16px'
                                            width='16px'
                                            fill='var(--tab-icon-tutorials)'
                                            className='icon-general-fill-g-path tutorials-tab-icon'
                                        />
                                        <Localize i18n_default_text='Tutorials' />
                                    </>
                                }
                                id='id-tutorials'
                            >
                                <div className='tutorials-wrapper'>
                                    <Suspense
                                        fallback={
                                            <ChunkLoader message={localize('Please wait, loading tutorials...')} />
                                        }
                                    >
                                        <Tutorial handleTabChange={handleTabChange} />
                                    </Suspense>
                                </div>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartTradingviewCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-tradingview)'
                                        />
                                        <Localize i18n_default_text='TradingView' />
                                    </>
                                }
                                id='id-tradingview'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading TradingView...')} />}
                                >
                                    <TradingView />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedSignalCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-signal-engine)'
                                        />
                                        <Localize i18n_default_text='Signal Engine' />
                                    </>
                                }
                                id='id-signal-engine'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading signal engine...')} />
                                    }
                                >
                                    <SignalEngine />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedGaugeMaxCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-smart-analysis)'
                                        />
                                        <Localize i18n_default_text='Smart Analysis' />
                                    </>
                                }
                                id='id-smart-analysis'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading smart analysis...')} />
                                    }
                                >
                                    <SmartAnalysis />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedSearchCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-scanner)'
                                        />
                                        <Localize i18n_default_text='Scanner' />
                                    </>
                                }
                                id='id-scanner'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading scanner...')} />}
                                >
                                    <Scanner />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedSlidersCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-trade-setup)'
                                        />
                                        <Localize i18n_default_text='Trade Setup' />
                                    </>
                                }
                                id='id-trade-setup'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading trade setup...')} />}
                                >
                                    <TradeSetup />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedLightbulbCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-digit-psychology)'
                                        />
                                        <Localize i18n_default_text='Digit Psychology' />
                                    </>
                                }
                                id='id-digit-psychology'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading digit psychology...')} />
                                    }
                                >
                                    <DigitPsychology />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedGearCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-tools)'
                                        />
                                        <Localize i18n_default_text='Tools' />
                                    </>
                                }
                                id='id-tools'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading tools...')} />}
                                >
                                    <Tools />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedAndroidCaptionIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-agent)'
                                        />
                                        <Localize i18n_default_text='Agent' />
                                    </>
                                }
                                id='id-agent'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading agent...')} />}
                                >
                                    <Agent />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedUsersCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-copy-trading)'
                                        />
                                        <Localize i18n_default_text='Copy Trading' />
                                    </>
                                }
                                id='id-copy-trading'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading copy trading...')} />
                                    }
                                >
                                    <CopyTrading />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPercentCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-analysis-tool)'
                                        />
                                        <Localize i18n_default_text='Analysis Tool' />
                                    </>
                                }
                                id='id-analysis-tool'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading analysis tool...')} />
                                    }
                                >
                                    <AnalysisTool />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedArrowUpArrowDownCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-manual-trader)'
                                        />
                                        <Localize i18n_default_text='Manual Trader' />
                                    </>
                                }
                                id='id-manual-trader'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading manual trader...')} />
                                    }
                                >
                                    <ManualTrader />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedShieldCheckCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--tab-icon-risk-calculator)'
                                        />
                                        <Localize i18n_default_text='Risk Calculator' />
                                    </>
                                }
                                id='id-risk-calculator'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading risk calculator...')} />
                                    }
                                >
                                    <RiskCalculator />
                                </Suspense>
                            </div>
                        </Tabs>
                        {!isDesktop && right_tab_shadow && <span className='tabs-shadow tabs-shadow--right' />}{' '}
                    </div>
                </div>
            </div>
            <DesktopWrapper>
                <div className='main__run-strategy-wrapper'>
                    <RunPanel />
                </div>
                <ChartModal />
                <TradingViewModal />
            </DesktopWrapper>
            <MobileWrapper>{!is_open && <RunPanel />}</MobileWrapper>
            <Dialog
                cancel_button_text={cancel_button_text || localize('Cancel')}
                className='dc-dialog__wrapper--fixed'
                confirm_button_text={ok_button_text || localize('Ok')}
                has_close_icon
                is_mobile_full_width={false}
                is_visible={is_dialog_open}
                onCancel={onCancelButtonClick ?? undefined}
                onClose={onCloseDialog}
                onConfirm={onOkButtonClick ?? onCloseDialog}
                portal_element_id='modal_root'
                title={title}
                login={handleLoginGeneration}
                dismissable={dismissable} // Prevents closing on outside clicks
                is_closed_on_cancel={is_closed_on_cancel}
            >
                {message}
            </Dialog>
            <FloatingRunBot />
        </React.Fragment>
    );
});

export default AppWrapper;
