import { TStores } from '@deriv/stores/types';
import { TWebSocket } from './ws.types';

export type TApiHelpersStore = {
    server_time: TStores['common']['server_time'];
    ws: TWebSocket;
};
