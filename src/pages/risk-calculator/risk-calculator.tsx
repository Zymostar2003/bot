import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { sendToBotBuilder } from '@/utils/send-to-bot-builder';
import { isDollarAccountCurrency } from './currency';
import MartingaleCalculator from './martingale-calculator';
import './risk-calculator.scss';

const RiskCalculator = observer(() => {
    const root_store = useStore();
    const { client } = root_store;
    const account_currency = client.is_logged_in ? client.currency : '';
    // Dollar accounts start in USDT; otherwise (logged out, or a non-dollar account) start in KES.
    const is_dollar_account = !!account_currency && isDollarAccountCurrency(account_currency);

    return (
        <div className='risk-calculator'>
            <div className='risk-calculator__body'>
                <MartingaleCalculator
                    defaultCurrency={is_dollar_account ? 'USDT' : 'KES'}
                    balanceUsdt={is_dollar_account ? Number(client.balance) || undefined : undefined}
                    // Only offered for a logged-in dollar account, so the USDT figures match the bot's currency.
                    onUseValues={
                        is_dollar_account
                            ? (result, inputs) => {
                                  sendToBotBuilder(root_store, {
                                      stake: result.stake,
                                      take_profit: result.take_profit,
                                      stop_loss: result.stop_loss,
                                      martingale_size: inputs.multiplier,
                                  });
                              }
                            : undefined
                    }
                />
            </div>
        </div>
    );
});

export default RiskCalculator;
