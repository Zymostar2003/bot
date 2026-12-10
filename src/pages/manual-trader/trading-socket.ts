type TApiError = { code?: string; message?: string };
type TMessage = { msg_type?: string; req_id?: number; error?: TApiError; [key: string]: unknown };

const REQUEST_TIMEOUT_MS = 15000;

export const getErrorMessage = (error: unknown, fallback = 'Something went wrong.') =>
    (error as TApiError)?.message || (error instanceof Error ? error.message : '') || fallback;

// Minimal request/response client over one authenticated options WebSocket (opened from an OTP URL).
// Responses are matched by req_id; streamed messages (proposal_open_contract) go to `onStream`.
export default class TradingSocket {
    private ws: WebSocket | null = null;
    private next_req_id = 1;
    private pending = new Map<number, { resolve: (m: TMessage) => void; reject: (e: unknown) => void }>();
    private stream_listeners = new Map<number, (m: TMessage) => void>();

    // `onUnexpectedClose` fires if the server drops the connection (not after close()).
    open(url: string, onUnexpectedClose?: () => void) {
        return new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(url);
            this.ws = ws;
            ws.onopen = () => resolve();
            ws.onerror = () => reject(new Error('Could not connect to the trading server.'));
            ws.onclose = () => {
                if (this.ws === ws) {
                    this.ws = null;
                    onUnexpectedClose?.();
                }
                this.pending.forEach(({ reject: rejectPending }) =>
                    rejectPending(new Error('Connection to the trading server closed.'))
                );
                this.pending.clear();
                this.stream_listeners.clear();
            };
            ws.onmessage = event => {
                let message: TMessage;
                try {
                    message = JSON.parse(event.data);
                } catch {
                    return;
                }
                const req_id = Number(message.req_id);
                const waiter = this.pending.get(req_id);
                if (waiter) {
                    this.pending.delete(req_id);
                    if (message.error) waiter.reject(message.error);
                    else waiter.resolve(message);
                }
                this.stream_listeners.get(req_id)?.(message);
            };
        });
    }

    send(payload: Record<string, unknown>, onStream?: (message: TMessage) => void) {
        return new Promise<TMessage>((resolve, reject) => {
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
                reject(new Error('Not connected to the trading server.'));
                return;
            }
            const req_id = this.next_req_id++;
            const timer = setTimeout(() => {
                if (this.pending.delete(req_id)) reject(new Error('The trading server did not respond in time.'));
            }, REQUEST_TIMEOUT_MS);
            this.pending.set(req_id, {
                resolve: message => {
                    clearTimeout(timer);
                    resolve(message);
                },
                reject: error => {
                    clearTimeout(timer);
                    reject(error);
                },
            });
            if (onStream) this.stream_listeners.set(req_id, onStream);
            this.ws.send(JSON.stringify({ ...payload, req_id }));
        });
    }

    close() {
        const { ws } = this;
        this.ws = null;
        ws?.close();
    }
}
