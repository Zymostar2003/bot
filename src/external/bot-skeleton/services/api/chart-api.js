import { connectionLog } from '@/utils/connection-log';
import { isSocketDown, LivenessMonitor, ReconnectScheduler, sendPing, WS_OPEN } from '@/utils/connection-recovery';
import { NETWORK_RESTORED_EVENT } from '@/utils/network-recovery';
import { PAGE_WAKE_EVENT, WAKE_PONG_TIMEOUT_MS } from '@/utils/page-lifecycle';
import { generateDerivApiInstance, V2GetActiveToken } from './appId';

class ChartAPI {
    api;
    is_authorized = false;
    /** Whether the chart's socket is open. The chart passes it to SmartCharts as `isConnectionOpened`: SmartCharts
     * asks for its data again only when that goes from false to true, so a chart whose socket was replaced after a
     * Wi-Fi drop (while the flag stayed true) kept its subscription on the dead socket and froze. */
    is_open = false;
    status_listeners = new Set();
    closed_at = 0;

    // Same recovery as api-base: retries with growing gaps, and replaces a socket that stopped answering or never
    // finished connecting.
    reconnect_scheduler = new ReconnectScheduler(() => {
        if (this.isSocketDown()) this.init(true);
    });

    liveness = new LivenessMonitor({
        ping: sendPing,
        onDead: (socket, reason) => {
            if (socket !== this.api?.connection) return;
            connectionLog('chart', `chart socket dead (${reason}): replacing it`);
            this.init(true);
        },
    });

    isSocketDown() {
        return isSocketDown(this.api?.connection);
    }

    isCurrentSocket(event) {
        return !event?.target || event.target === this.api?.connection;
    }

    /** Calls `listener(is_open)` whenever the chart socket opens or closes; returns the unsubscribe function. */
    onStatusChange(listener) {
        this.status_listeners.add(listener);
        return () => this.status_listeners.delete(listener);
    }

    setOpen(is_open) {
        if (this.is_open === is_open) return;
        this.is_open = is_open;
        this.status_listeners.forEach(listener => listener(is_open));
    }

    onsocketopen = event => {
        if (!this.isCurrentSocket(event)) return;
        this.reconnect_scheduler.reset();
        this.liveness.watch(this.api.connection);
        if (this.closed_at) {
            connectionLog(
                'chart',
                `chart socket reconnected after ${((Date.now() - this.closed_at) / 1000).toFixed(1)}s`
            );
            this.closed_at = 0;
        }
        this.setOpen(true);
        // When socket opens, authorize the connection
        this.authorizeChartConnection();
    };

    onsocketclose = event => {
        if (!this.isCurrentSocket(event)) return;
        this.is_authorized = false;
        this.liveness.stop();
        this.markClosed('chart socket closed: reconnecting');
        this.reconnect_scheduler.schedule();
    };

    markClosed(message) {
        if (!this.closed_at) {
            this.closed_at = Date.now();
            connectionLog('chart', message);
        }
        this.setOpen(false);
    }

    init = async (force_create_connection = false) => {
        if (!this.api || force_create_connection) {
            if (this.api?.connection) {
                this.api.connection.removeEventListener('open', this.onsocketopen);
                this.api.connection.removeEventListener('close', this.onsocketclose);
                this.api.disconnect();
                // The old socket's close event is no longer heard: tell the chart now, so it subscribes again once
                // the new socket opens.
                this.markClosed('chart socket replaced');
            }
            this.liveness.stop();
            this.is_authorized = false;
            this.api = await generateDerivApiInstance();
            this.api?.connection.addEventListener('open', this.onsocketopen);
            this.api?.connection.addEventListener('close', this.onsocketclose);
            if (this.api?.connection) this.liveness.watch(this.api.connection);
        }
        this.getTime();
        if (!this.has_window_listeners && typeof window !== 'undefined') {
            this.has_window_listeners = true;
            window.addEventListener('online', this.reconnectIfNotConnected);
            // The network watchdog saw the connection come back (phones often send no `online` event).
            window.addEventListener(NETWORK_RESTORED_EVENT, this.reconnectIfNotConnected);
            // Chrome paused/restored the page or the network switched (see page-lifecycle.ts).
            window.addEventListener(PAGE_WAKE_EVENT, this.onPageWake);
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') this.reconnectIfNotConnected();
            });
        }
    };

    authorizeChartConnection = async () => {
        // If already authorized, don't authorize again
        if (this.is_authorized) return;

        const token = V2GetActiveToken();
        if (!token || !this.api) return;

        try {
            const { error } = await this.api.authorize(token);

            if (error) {
                console.error('Chart API authorization error:', error);
                this.is_authorized = false;
            } else {
                console.log('Chart WebSocket connection authorized successfully');
                this.is_authorized = true;
            }
        } catch (e) {
            console.error('Chart API authorization failed:', e);
            this.is_authorized = false;
        }
    };

    getTime() {
        if (!this.time_interval) {
            this.time_interval = setInterval(() => {
                // Only on an open socket: requests on a closed one fail at once (see appId.js).
                if (this.api?.connection?.readyState !== WS_OPEN) return;
                this.api.send({ time: 1 }).catch(() => undefined);
            }, 30000);
        }
    }

    // Back online, page shown, or the watchdog saw the network return: reconnect now if the socket is down, else
    // check it still answers (a socket still connecting from before the network came back is replaced).
    reconnectIfNotConnected = () => {
        if (!this.api) return;
        if (this.isSocketDown()) this.reconnect_scheduler.now();
        else this.liveness.probe();
    };

    onPageWake = () => {
        if (!this.api) return;
        if (this.isSocketDown()) this.reconnect_scheduler.now();
        else this.liveness.probe(WAKE_PONG_TIMEOUT_MS);
    };
}

const chart_api = new ChartAPI();

export default chart_api;
