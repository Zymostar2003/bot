import { LivenessMonitor, ReconnectScheduler, sendPing } from '@/utils/connection-recovery';
import { generateDerivApiInstance, V2GetActiveToken } from './appId';

class ChartAPI {
    api;
    is_authorized = false;

    // Same recovery as api-base: retries with growing gaps, and replaces a socket that stopped answering.
    reconnect_scheduler = new ReconnectScheduler(() => {
        if (this.isSocketDown()) this.init(true);
    });

    liveness = new LivenessMonitor({
        ping: sendPing,
        onDead: socket => {
            if (socket === this.api?.connection) this.init(true);
        },
    });

    isSocketDown() {
        const ready_state = this.api?.connection?.readyState;
        return ready_state === undefined || ready_state > 1;
    }

    isCurrentSocket(event) {
        return !event?.target || event.target === this.api?.connection;
    }

    onsocketopen = event => {
        if (!this.isCurrentSocket(event)) return;
        this.reconnect_scheduler.reset();
        this.liveness.watch(this.api.connection);
        // When socket opens, authorize the connection
        this.authorizeChartConnection();
    };

    onsocketclose = event => {
        if (!this.isCurrentSocket(event)) return;
        this.is_authorized = false;
        this.liveness.stop();
        this.reconnect_scheduler.schedule();
    };

    init = async (force_create_connection = false) => {
        if (!this.api || force_create_connection) {
            if (this.api?.connection) {
                this.api.connection.removeEventListener('open', this.onsocketopen);
                this.api.connection.removeEventListener('close', this.onsocketclose);
                this.api.disconnect();
            }
            this.liveness.stop();
            this.is_authorized = false;
            this.api = await generateDerivApiInstance();
            this.api?.connection.addEventListener('open', this.onsocketopen);
            this.api?.connection.addEventListener('close', this.onsocketclose);
        }
        this.getTime();
        if (!this.has_window_listeners && typeof window !== 'undefined') {
            this.has_window_listeners = true;
            window.addEventListener('online', this.reconnectIfNotConnected);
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
                this.api.send({ time: 1 });
            }, 30000);
        }
    }

    reconnectIfNotConnected = () => {
        if (!this.api) return;
        if (this.isSocketDown()) this.reconnect_scheduler.now();
        else if (this.api.connection.readyState === 1) this.liveness.probe();
    };
}

const chart_api = new ChartAPI();

export default chart_api;
