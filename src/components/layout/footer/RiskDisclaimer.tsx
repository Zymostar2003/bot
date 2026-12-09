import { useState } from 'react';
import { AppIcon } from '@/components/shared/app-icon';
import Modal from '@/components/shared_ui/modal';
import { Localize, useTranslations } from '@deriv-com/translations';

type TRiskDisclaimerModal = {
    is_open: boolean;
    onClose: () => void;
};

export const RiskDisclaimerModal = ({ is_open, onClose }: TRiskDisclaimerModal) => {
    const { localize } = useTranslations();

    return (
        <Modal
            className='risk-disclaimer-modal'
            is_open={is_open}
            toggleModal={onClose}
            title={localize('Risk Disclaimer')}
            width='min(52rem, calc(100vw - 3.2rem))'
            should_close_on_click_outside
        >
            <div className='risk-disclaimer-modal__body'>
                <p>
                    <Localize i18n_default_text='Deriv offers complex derivatives, such as options and contracts for difference ("CFDs"). These products may not be suitable for all clients, and trading them puts you at risk. Please make sure that you understand the following risks before trading Deriv products:' />
                </p>
                <ul>
                    <li>
                        <Localize i18n_default_text='You may lose some or all of the money you invest in the trade.' />
                    </li>
                    <li>
                        <Localize i18n_default_text='If your trade involves currency conversion, exchange rates will affect your profit and loss.' />
                    </li>
                    <li>
                        <Localize i18n_default_text='You should never trade with borrowed money or with money that you cannot afford to lose.' />
                    </li>
                </ul>
            </div>
        </Modal>
    );
};

type TRiskDisclaimer = {
    // When set, the caller owns the modal (e.g. the mobile menu, whose drawer unmounts on close).
    onClick?: () => void;
};

const RiskDisclaimer = ({ onClick }: TRiskDisclaimer) => {
    const [is_open, setIsOpen] = useState(false);

    return (
        <>
            <button type='button' className='app-footer__risk-disclaimer' onClick={onClick ?? (() => setIsOpen(true))}>
                <AppIcon name='warning' />
                <Localize i18n_default_text='Risk Disclaimer' />
            </button>
            {!onClick && <RiskDisclaimerModal is_open={is_open} onClose={() => setIsOpen(false)} />}
        </>
    );
};

export default RiskDisclaimer;
