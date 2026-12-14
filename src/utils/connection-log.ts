import { debugLog } from './debug-console';

// Connection events worth seeing without ?debug=1: a socket dropped, gave up connecting, came back, live data
// resumed. One line per change (not per tick or retry), in the browser console as "[connection] ...", and in the
// on-phone debug console and its black box when that is turned on.
export const connectionLog = (area: string, message: string) => {
    // eslint-disable-next-line no-console
    console.info(`[connection] [${area}] ${message}`);
    debugLog(area, message);
};
