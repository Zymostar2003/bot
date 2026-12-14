import { CONNECTION_LOST_ERROR, DISCONNECT_ERROR, generateDerivApiInstance } from '../appId';

class FakeSocket extends EventTarget {
    readyState = 0; // CONNECTING
    sent = [];
    send(data) {
        this.sent.push(JSON.parse(data));
    }
    open() {
        this.readyState = 1;
        this.onopen?.();
        this.dispatchEvent(new Event('open'));
    }
    close() {
        this.readyState = 3;
        this.onclose?.();
        this.dispatchEvent(new Event('close'));
    }
}

let mockSocket;
jest.mock('../public-socket', () => ({
    createPublicSocket: () => mockSocket,
}));

const errorCode = promise =>
    promise.then(
        () => 'resolved',
        e => e?.error?.code
    );

describe('generateDerivApiInstance after the connection drops', () => {
    beforeAll(() => {
        // The API middleware times requests; jsdom has no performance marks.
        performance.mark = performance.mark ?? jest.fn();
        performance.measure = performance.measure ?? jest.fn(() => ({ startTime: 0 }));
    });
    beforeEach(() => {
        mockSocket = new FakeSocket();
        localStorage.removeItem('config.server_url');
    });

    it('fails requests still waiting for a socket that closes before it opens, instead of waiting forever', async () => {
        const api = generateDerivApiInstance();
        const request = errorCode(api.send({ ticks_history: 'R_100', subscribe: 1 }));
        mockSocket.close();
        await expect(request).resolves.toBe(DISCONNECT_ERROR);
    });

    it('fails requests already sent when the socket closes, so retries go to the new socket', async () => {
        const api = generateDerivApiInstance();
        mockSocket.open();
        const request = errorCode(api.send({ active_symbols: 'brief' }));
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(mockSocket.sent.map(r => Object.keys(r)[0])).toContain('active_symbols');
        mockSocket.close();
        await expect(request).resolves.toBe(DISCONNECT_ERROR);
    });

    it('does not let a buy that reached the server be retried blindly', async () => {
        const api = generateDerivApiInstance();
        mockSocket.open();
        const request = errorCode(api.send({ buy: 'abc', price: 1 }));
        await new Promise(resolve => setTimeout(resolve, 0));
        mockSocket.close();
        await expect(request).resolves.toBe(CONNECTION_LOST_ERROR);
    });

    it('fails at once a request made on a socket that is already closed', async () => {
        const api = generateDerivApiInstance();
        mockSocket.open();
        mockSocket.close();
        await expect(errorCode(api.send({ time: 1 }))).resolves.toBe(DISCONNECT_ERROR);
    });
});
