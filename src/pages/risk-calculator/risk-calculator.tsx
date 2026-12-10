import { observer } from 'mobx-react-lite';
import { DBOT_TABS } from '@/constants/bot-contents';
import { useStore } from '@/hooks/useStore';
import { isDollarAccountCurrency } from './currency';
import MartingaleCalculator from './martingale-calculator';
import './risk-calculator.scss';

const RiskCalculator = observer(() => {
    const { client, trade_setup, dashboard } = useStore();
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
                                  trade_setup.setStake(result.stake);
                                  trade_setup.setTakeProfit(result.take_profit);
                                  trade_setup.setStopLoss(result.stop_loss);
                                  trade_setup.setMartingaleSize(inputs.multiplier);
                                  dashboard.setActiveTab(DBOT_TABS.TRADE_SETUP);
                              }
                            : undefined
                    }
                />
            </div>
        </div>
    );
});

export default RiskCalculator;
