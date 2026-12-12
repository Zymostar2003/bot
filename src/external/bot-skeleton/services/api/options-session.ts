// The account the bot trades on when the user signed in with the new Deriv login (OAuth, Deriv's options API)
// rather than the legacy one. The app sets it (src/app/options-bridge.ts) from the account picked in the header;
// api_base reads it to open the account's authenticated socket instead of the public one.
//
// No token lives here: getSocketUrl asks Deriv for a fresh one-time socket address (OTP, valid 120 s, single use)
// each time the bot engine connects or reconnects.

export type TOptionsSession = {
    account_id: string;
    currency: string;
    is_virtual: boolean;
    balance: number;
    getSocketUrl: () => Promise<string>;
    /** Balance pushed by the trading socket. */
    onBalance?: (balance: number) => void;
    /** A contract was bought or sold on the trading socket. */
    onTransaction?: () => void;
};

let session: TOptionsSession | null = null;

export const setOptionsSession = (next: TOptionsSession | null) => {
    session = next;
};

export const getOptionsSession = () => session;

// What the bot's generated code passes to Bot.init in place of a legacy token. It only marks the run as logged in;
// it is not a credential, and the access token never goes into the bot's code.
export const optionsBotToken = (account_id: string) => `options:${account_id}`;
