import { CHAT_RESTART_AWAY_MS, shouldRestartChat } from '../firebase-backend';

describe('shouldRestartChat', () => {
    it('restarts a connection Firebase says is down', () => {
        expect(shouldRestartChat(false)).toBe(true);
        expect(shouldRestartChat(true)).toBe(false);
    });

    it('restarts a connected one after a long time away or a network change, not after a quick look away', () => {
        expect(shouldRestartChat(true, { reason: 'shown again', away_ms: 2000 })).toBe(false);
        expect(shouldRestartChat(true, { reason: 'shown again', away_ms: CHAT_RESTART_AWAY_MS })).toBe(true);
        expect(shouldRestartChat(true, { reason: 'network changed', away_ms: 0 })).toBe(true);
        expect(shouldRestartChat(true, { reason: 'resumed after a pause, online', away_ms: 0 })).toBe(true);
    });
});
