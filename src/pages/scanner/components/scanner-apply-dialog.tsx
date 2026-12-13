import { observer } from 'mobx-react-lite';
import Dialog from '@/components/shared_ui/dialog';
import Text from '@/components/shared_ui/text';
import SignalActions from '@/components/signal-actions';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';
import { useScannerStore } from '../use-scanner-store';
import { getContractText } from './contract-text';

// Faithful port of _scShowRiskDisclaimer (reference/index-335-black-bars.html, lines
// 23063-23113) — shown before activating any scanned signal, reusing dbot's existing
// Dialog primitive (src/components/shared_ui/dialog/dialog.tsx) rather than building a new
// modal from scratch, per task instructions.
const ScannerApplyDialog = observer(() => {
    const scanner_store = useScannerStore();
    const { run_panel } = useStore();
    const { is_confirm_open, pending_result, cancelApply, confirmApply } = scanner_store;

    return (
        <Dialog
            title={localize('Risk Check — Before You Activate')}
            is_visible={is_confirm_open}
            cancel_button_text={localize('Cancel')}
            // The three options below take the result; the dialog's own confirm button is not shown.
            onConfirm={() => confirmApply('open')}
            onCancel={cancelApply}
            className='scanner-apply'
            is_mobile_full_width={false}
            // Dialog's TDialog type marks `login` required even though it's only used for
            // the cancel button's special-cased "Log in" label (dialog.tsx's handleCancel) —
            // every other Dialog consumer in the codebase (delete-dialog.tsx,
            // route-prompt-dialog.tsx, etc.) has the same pre-existing gap; this is a no-op
            // stub, not a real login flow, since Scanner's cancel button never reads "Log in".
            login={() => {}}
        >
            <div className='scanner-apply-dialog'>
                <Text as='p' size='xs' color='prominent'>
                    {localize('Signals use past ticks and can change fast. Please:')}
                </Text>
                <ul className='scanner-apply-dialog__checklist'>
                    <li>{localize('Re-check the live analysis — confirm the pattern still holds')}</li>
                    <li>{localize("Verify the market hasn't reversed since the scan")}</li>
                    <li>{localize('Only risk what you can afford to lose')}</li>
                </ul>
                <Text as='p' size='xxs' color='less-prominent'>
                    {localize('No signal is a guarantee. You are responsible for every trade you place.')}
                </Text>
                {pending_result && (
                    <Text as='p' size='xs' weight='bold'>
                        {pending_result.assetLabel} — {getContractText(pending_result)}
                    </Text>
                )}
                {/* Three ways to take it, side by side: Open bot (you press Run), Auto run, AI mode. */}
                <SignalActions
                    is_ready={!!pending_result}
                    is_busy={false}
                    is_bot_running={run_panel.is_running}
                    onStart={confirmApply}
                    contract={pending_result?.ct}
                />
            </div>
        </Dialog>
    );
});

export default ScannerApplyDialog;
