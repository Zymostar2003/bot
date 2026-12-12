import { observer } from 'mobx-react-lite';
import AppTabs, { TAppTab } from '@/components/shared/app-tabs';
import { useStore } from '@/hooks/useStore';
import { TSaContractType } from '@/utils/smart-analysis/types';
import { localize } from '@deriv-com/translations';

// Contract-type switcher, as the same chip row the Scanner uses (labels only, one line). Hidden for
// categories where the reference's showNav gate is false (anything other than Volatility and Jump
// indices; see SmartAnalysisStore.show_contract_nav). Labels are built on render to follow the language.
const getTabs = (): TAppTab<TSaContractType>[] => [
    { key: 'rise_fall', label: localize('Rise/Fall') },
    { key: 'even_odd', label: localize('Even/Odd') },
    { key: 'over_under', label: localize('Over/Under') },
    { key: 'matches_differs', label: localize('Match/Differ') },
];

const ContractTypeNav = observer(() => {
    const { smart_analysis } = useStore();
    const { show_contract_nav, contract_type, setContractType } = smart_analysis;

    if (!show_contract_nav) return null;

    return (
        <AppTabs
            className='smart-analysis-contract-nav'
            variant='chips'
            tabs={getTabs()}
            active={contract_type}
            onChange={setContractType}
        />
    );
});

export default ContractTypeNav;
