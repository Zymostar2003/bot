import { SOCIAL_LINKS, TSocialNetwork } from '@/constants/social-links';
import { Localize } from '@deriv-com/translations';
import { SOCIAL_ICONS } from './social-icons';

const NETWORKS: TSocialNetwork[] = ['whatsapp', 'telegram', 'tiktok', 'facebook', 'youtube'];

// "Follow us" in the side menu: one tile per network. A tile links out once its address is set in
// constants/social-links.ts.
const SocialLinks = ({ links = SOCIAL_LINKS }: { links?: Record<TSocialNetwork, string> }) => (
    <div className='social-links' data-testid='dt_social_links'>
        <p className='social-links__title'>
            <Localize i18n_default_text='Follow us' />
        </p>
        <ul className='social-links__list'>
            {NETWORKS.map(network => {
                const { label, Icon } = SOCIAL_ICONS[network];
                const href = links[network];
                const content = (
                    <>
                        <span className='social-links__badge'>
                            <Icon size={28} />
                        </span>
                        <span className='social-links__label'>{label}</span>
                    </>
                );
                return (
                    <li key={network}>
                        {href ? (
                            <a
                                className='social-links__item'
                                href={href}
                                target='_blank'
                                rel='noopener noreferrer'
                                aria-label={label}
                            >
                                {content}
                            </a>
                        ) : (
                            <span className='social-links__item' aria-label={label}>
                                {content}
                            </span>
                        )}
                    </li>
                );
            })}
        </ul>
    </div>
);

export default SocialLinks;
