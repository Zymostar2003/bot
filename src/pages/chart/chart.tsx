import { useEffect, useRef, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { connectionLog } from '@/utils/connection-log';
import { requestNetworkRefresh } from '@/utils/network-recovery';
import { createTickWatch } from '@/utils/tick-watch';
import {
    ActiveSymbolsRequest,
    ServerTimeRequest,
    TicksHistoryResponse,
    TicksStreamRequest,
    TradingTimesRequest,
} from '@deriv/api-types';
import { ChartTitle, SmartChart } from '@deriv/deriv-charts';
import { useDevice } from '@deriv-com/ui';
import ToolbarWidgets from './toolbar-widgets';
import '@deriv/deriv-charts/dist/smartcharts.css';

type TError = null | {
    error?: {
        code?: string;
        message?: string;
    };
};

// The chart's one live stream listener. Each new subscription (new symbol, timeframe, or the chart asking again
// after a reconnect) replaces it: they used to pile up, every old one still passing every message to the chart.
let live_listener: { unsubscribe?: () => void } | null = null;
const dropLiveListener = () => {
    live_listener?.unsubscribe?.();
    live_listener = null;
};

// Whether the chart's socket is open, for SmartCharts' `isConnectionOpened` (see chart_api.is_open).
const useChartConnection = () => {
    const [is_open, setIsOpen] = useState<boolean>(() => !!chart_api.is_open);
    useEffect(() => {
        const unsubscribe = chart_api.onStatusChange(setIsOpen);
        return () => {
            unsubscribe();
        };
    }, []);
    return is_open;
};

const Chart = observer(({ show_digits_stats }: { show_digits_stats: boolean }) => {
    const barriers: [] = [];
    const { common, ui } = useStore();
    const { chart_store, run_panel, dashboard } = useStore();
    const [isSafari, setIsSafari] = useState(false);
    // Boolean state to control whether to refresh active symbols
    const [activeSymbols, setActiveSymbols] = useState<any[]>([]);
    const { activeLoginid } = useApiBase();

    const {
        chart_type,
        getMarketsOrder,
        granularity,
        onSymbolChange,
        setChartStatus,
        symbol,
        updateChartType,
        updateGranularity,
        updateSymbol,
        setChartSubscriptionId,
        chart_subscription_id,
    } = chart_store;
    const chartSubscriptionIdRef = useRef(chart_subscription_id);
    const tickWatchRef = useRef(createTickWatch());
    const is_chart_connected = useChartConnection();
    const was_stalled = useRef(false);
    const resumed_from = useRef(0);

    // A chart whose ticks stopped while its socket stayed open (Wi-Fi off and on): first replace the chart's
    // socket (SmartCharts then subscribes again on the new one), and refresh the page only if that did not help.
    useEffect(() => {
        const timer = setInterval(() => {
            if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
            if (!tickWatchRef.current.isStalled()) return;
            tickWatchRef.current.reset();
            if (!was_stalled.current) {
                was_stalled.current = true;
                resumed_from.current = Date.now();
                connectionLog('chart', 'chart ticks stopped: reconnecting the chart');
                chart_api.init(true);
                return;
            }
            was_stalled.current = false;
            connectionLog('chart', 'chart ticks still stopped after reconnecting: asking for a page refresh');
            requestNetworkRefresh();
        }, 5000);
        return () => clearInterval(timer);
    }, []);

    useEffect(() => {
        if (!is_chart_connected) resumed_from.current = resumed_from.current || Date.now();
    }, [is_chart_connected]);
    const { isDesktop, isMobile } = useDevice();
    const { is_drawer_open } = run_panel;
    const { is_chart_modal_visible } = dashboard;
    const settings = {
        assetInformation: false, // ui.is_chart_asset_info_visible,
        countdown: true,
        isHighestLowestMarkerEnabled: false, // TODO: Pending UI,
        language: common.current_language.toLowerCase(),
        position: ui.is_chart_layout_default ? 'bottom' : 'left',
        theme: ui.is_dark_mode_on ? 'dark' : 'light',
    };

    useEffect(() => {
        // Safari browser detection
        const isSafariBrowser = () => {
            const ua = navigator.userAgent.toLowerCase();
            return ua.indexOf('safari') !== -1 && ua.indexOf('chrome') === -1 && ua.indexOf('android') === -1;
        };

        setIsSafari(isSafariBrowser());

        return () => {
            dropLiveListener();
            chart_api.api?.forgetAll('ticks').catch(() => undefined);
        };
    }, []);

    useEffect(() => {
        chartSubscriptionIdRef.current = chart_subscription_id;
    }, [chart_subscription_id]);

    useEffect(() => {
        if (!symbol) updateSymbol();
    }, [symbol, updateSymbol]);

    // Function to fetch active symbols using chart_api
    const fetchActiveSymbols = async () => {
        try {
            // Then fetch active symbols
            const response = await chart_api.api.send({ active_symbols: 'brief' });
            if (response && response.active_symbols) {
                setActiveSymbols(response.active_symbols);
            }
        } catch (error) {
            console.error('Failed to fetch active symbols:', error);
        }
    };

    // Initialize previousLoginIdRef when component mounts and detect account changes
    useEffect(() => {
        // First time initialization
        if (activeLoginid && chart_api.is_authorized) {
            fetchActiveSymbols();
        }
    }, [activeLoginid, chart_api.is_authorized]);

    const requestAPI = (req: ServerTimeRequest | ActiveSymbolsRequest | TradingTimesRequest) => {
        return chart_api.api.send(req);
    };
    const requestForgetStream = (subscription_id: string) => {
        // The id belongs to the socket it was made on: after a reconnect the server no longer knows it.
        subscription_id && chart_api.api.forget(subscription_id).catch(() => undefined);
    };

    const requestSubscribe = async (req: TicksStreamRequest, callback: (data: any) => void) => {
        try {
            requestForgetStream(chartSubscriptionIdRef.current);
            tickWatchRef.current.reset();
            const history = await chart_api.api.send(req);
            setChartSubscriptionId(history?.subscription?.id);
            if (history) callback(history);
            if (req.subscribe === 1 && history?.subscription?.id) {
                const subscription_id = history.subscription.id;
                dropLiveListener();
                live_listener = chart_api.api.onMessage()?.subscribe(({ data }: { data: TicksHistoryResponse }) => {
                    const live = data as { msg_type?: string; subscription?: { id?: string } };
                    // Only this stream's ticks and candles: not the answers to other requests on the socket.
                    if (
                        (live?.msg_type !== 'tick' && live?.msg_type !== 'ohlc') ||
                        live.subscription?.id !== subscription_id
                    )
                        return;
                    tickWatchRef.current.tick();
                    if (resumed_from.current) {
                        connectionLog(
                            'chart',
                            `live chart data resumed after ${((Date.now() - resumed_from.current) / 1000).toFixed(1)}s`
                        );
                        resumed_from.current = 0;
                        was_stalled.current = false;
                    }
                    callback(data);
                });
            }
        } catch (e) {
            // eslint-disable-next-line no-console
            (e as TError)?.error?.code === 'MarketIsClosed' && callback([]); //if market is closed sending a empty array  to resolve
            console.log((e as TError)?.error?.message);
        }
    };

    if (!symbol) return null;
    const is_connection_opened = !!chart_api?.api && is_chart_connected;
    return (
        <div
            className={classNames('dashboard__chart-wrapper', {
                'dashboard__chart-wrapper--expanded': is_drawer_open && isDesktop,
                'dashboard__chart-wrapper--modal': is_chart_modal_visible && isDesktop,
                'dashboard__chart-wrapper--safari': isSafari,
            })}
            dir='ltr'
        >
            <SmartChart
                id='dbot'
                barriers={barriers}
                showLastDigitStats={show_digits_stats}
                chartControlsWidgets={null}
                enabledChartFooter={false}
                chartStatusListener={(v: boolean) => setChartStatus(!v)}
                toolbarWidget={() => (
                    <ToolbarWidgets
                        updateChartType={updateChartType}
                        updateGranularity={updateGranularity}
                        position={!isDesktop ? 'bottom' : 'top'}
                        isDesktop={isDesktop}
                    />
                )}
                chartType={chart_type}
                isMobile={isMobile}
                enabledNavigationWidget={isDesktop}
                granularity={granularity}
                requestAPI={requestAPI}
                requestForget={() => {}}
                requestForgetStream={() => {}}
                requestSubscribe={requestSubscribe}
                settings={settings}
                symbol={symbol}
                topWidgets={() => <ChartTitle onChange={onSymbolChange} />}
                isConnectionOpened={is_connection_opened}
                getMarketsOrder={getMarketsOrder}
                chartData={{
                    activeSymbols: JSON.parse(JSON.stringify(activeSymbols)),
                }}
                isLive
                leftMargin={80}
            />
        </div>
    );
});

export default Chart;
