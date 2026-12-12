import { observer } from 'mobx-react-lite';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import { useStore } from '@/hooks/useStore';
import { maskToken } from '@/utils/copy-trading';
import { Localize, localize } from '@deriv-com/translations';

// copy_start lets another account's trades be placed on this one, so it never fires straight off a button click.
const CopyTradingConfirmDialog = observer(() => {
    const { copy_trading, client } = useStore();
    const { is_confirm_open, pending_request, cancelStartCopy, confirmStartCopy } = copy_trading;
    const request = pending_request && 'request' in pending_request ? pending_request.request : null;
    const currency = client?.currency ?? '';
    const limit = (value?: number) => (value === undefined ? localize('none') : `${value} ${currency}`.trim());

    return (
        <Dialog
            title={localize('Start copying this trader?')}
            is_visible={is_confirm_open}
            confirm_button_text={localize('Start copying')}
            cancel_button_text={localize('Cancel')}
            onConfirm={confirmStartCopy}
            onCancel={cancelStartCopy}
            is_mobile_full_width={false}
            className='copy-trading-dialog'
            login={() => {}}
        >
            <div className='copy-trading-confirm-dialog'>
                <Text as='p' size='xs' color='prominent'>
                    {localize(
                        'Every new trade this trader places will also be placed on your account, using your balance. You take their losses as well as their wins.'
                    )}
                </Text>
                {request && (
                    <ul className='copy-trading-confirm-dialog__checklist'>
                        <li>
                            <Localize
                                i18n_default_text='Token: {{token}}'
                                values={{ token: maskToken(request.copy_start) }}
                            />
                        </li>
                        <li>
                            <Localize
                                i18n_default_text='Min stake: {{value}}'
                                values={{ value: limit(request.min_trade_stake) }}
                            />
                        </li>
                        <li>
                            <Localize
                                i18n_default_text='Max stake: {{value}}'
                                values={{ value: limit(request.max_trade_stake) }}
                            />
                        </li>
                    </ul>
                )}
                <Text as='p' size='xxs' color='less-prominent'>
                    {localize(
                        "Only risk what you can afford to lose. A trader's past results don't guarantee future ones."
                    )}
                </Text>
            </div>
        </Dialog>
    );
});

export default CopyTradingConfirmDialog;
