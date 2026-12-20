import { render, screen } from '@testing-library/react';
import SocialLinks from '../social-links';

const NO_LINKS = { whatsapp: '', telegram: '', tiktok: '', facebook: '', youtube: '' };

describe('SocialLinks', () => {
    it('shows the five networks in order', () => {
        render(<SocialLinks links={NO_LINKS} />);
        expect(screen.getByText('Follow us')).toBeInTheDocument();
        const labels = screen.getAllByText(/WhatsApp|Telegram|TikTok|Facebook|YouTube/).map(el => el.textContent);
        expect(labels).toEqual(['WhatsApp', 'Telegram', 'TikTok', 'Facebook', 'YouTube']);
        expect(screen.queryAllByRole('link')).toHaveLength(0);
    });

    it('links out once an address is set', () => {
        render(<SocialLinks links={{ ...NO_LINKS, telegram: 'https://t.me/example' }} />);
        const link = screen.getByRole('link', { name: 'Telegram' });
        expect(link).toHaveAttribute('href', 'https://t.me/example');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('links to the WhatsApp group and the TikTok account by default', () => {
        render(<SocialLinks />);
        expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
            'href',
            'https://chat.whatsapp.com/HfIdA3Z9BMV51ErBGJj4Xx'
        );
        expect(screen.getByRole('link', { name: 'TikTok' })).toHaveAttribute(
            'href',
            'https://www.tiktok.com/@profits.co.ke'
        );
    });
});
