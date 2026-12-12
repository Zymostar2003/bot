import classNames from 'classnames';
import { TScanBrain } from '@/utils/scanner/types';
import { localize } from '@deriv-com/translations';

const MARK: Record<TScanBrain['stance'], string> = { agree: '✓', against: '✕', neutral: '·' };

// What the AI node (the same one on the Agent tab) makes of a digit result: ✓ it agrees, ✕ it
// prefers another pick, · no strong view; with how many of its branches back its own pick.
const ScannerBrainBadge = ({ brain }: { brain?: TScanBrain }) => {
    if (!brain) return null;
    const title =
        brain.stance === 'agree'
            ? localize('AI node agrees: {{pick}}, {{agree}} of {{total}} branches', brain)
            : brain.stance === 'against'
              ? localize('AI node disagrees: it prefers {{pick}} ({{agree}} of {{total}} branches)', brain)
              : localize('AI node: no strong view ({{pick}})', brain);
    return (
        <span
            className={classNames('scanner-brain-badge', `scanner-brain-badge--${brain.stance}`)}
            title={title}
            aria-label={title}
        >
            AI {MARK[brain.stance]} {brain.agree}/{brain.total}
        </span>
    );
};

export default ScannerBrainBadge;
