import TransactionsStore from '../transactions-store';

// The app's backup for contracts the bot lost track of (app-content passes every closed contract update here): it
// must not log a result the bot logs itself, e.g. the contract of a pair that isn't on the summary card.

jest.mock('@/external/bot-skeleton', () => ({ LogTypes: { PROFIT: 'profit', LOST: 'lost' } }));

type TCountsPair = (contract_id: number) => boolean;

const makeStore = (countsPairContract?: TCountsPair) => {
    const journal = { onLogSuccess: jest.fn() };
    const root_store = {
        journal,
        summary_card: { contract_info: { contract_id: 2 } },
        run_panel: { run_id: 'run-1' },
        dbot: { interpreter: { bot: { tradeEngine: { countsPairContract } } } },
    };
    const core = { client: { loginid: 'VRTC1' } };
    const store = new TransactionsStore(
        root_store as unknown as ConstructorParameters<typeof TransactionsStore>[0],
        core as unknown as ConstructorParameters<typeof TransactionsStore>[1]
    );
    return { store, journal };
};

const closed = (contract_id: number, profit: number) =>
    ({
        contract_id,
        profit,
        currency: 'USD',
        status: profit > 0 ? 'won' : 'lost',
        is_sold: 1,
        is_expired: 1,
        buy_price: 1,
        sell_price: 1 + profit,
        transaction_ids: { buy: contract_id * 10, sell: contract_id * 10 + 1 },
        date_start: 1700000000,
    }) as unknown as Parameters<TransactionsStore['updateResultsCompletedContract']>[0];

describe('TransactionsStore: results of contracts the bot lost track of', () => {
    it('logs a finished contract the bot no longer follows', () => {
        const { store, journal } = makeStore(() => false);

        store.updateResultsCompletedContract(closed(1, 1.4));

        expect(journal.onLogSuccess).toHaveBeenCalledWith({
            log_type: 'profit',
            extra: { currency: 'USD', profit: 1.4 },
        });
        expect(store.recovered_completed_transactions).toEqual([1]);
    });

    it('leaves alone a contract of a pair that the bot counts itself', () => {
        const counts = jest.fn(() => true);
        const { store, journal } = makeStore(counts);

        store.updateResultsCompletedContract(closed(1, -1));

        expect(counts).toHaveBeenCalledWith(1);
        expect(journal.onLogSuccess).not.toHaveBeenCalled();
        expect(store.recovered_completed_transactions).toEqual([]);
    });

    it('still skips the contract on the summary card', () => {
        const { store, journal } = makeStore(() => false);

        store.updateResultsCompletedContract(closed(2, 1.4));

        expect(journal.onLogSuccess).not.toHaveBeenCalled();
    });

    it('works with an engine that has no pairs', () => {
        const { store, journal } = makeStore(undefined);

        store.updateResultsCompletedContract(closed(1, -1));

        expect(journal.onLogSuccess).toHaveBeenCalledWith({ log_type: 'lost', extra: { currency: 'USD', profit: -1 } });
    });
});
