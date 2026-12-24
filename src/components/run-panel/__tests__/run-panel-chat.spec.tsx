import { mockStore, StoreProvider } from '@/hooks/useStore';
import { mock_ws } from '@/utils/mock';
import { useDevice } from '@deriv-com/ui';
import { render, screen } from '@testing-library/react';
import SocialChat from '../../social-chat/social-chat';
import RunPanel from '../run-panel';

jest.mock('@deriv-com/ui', () => ({
    ...jest.requireActual('@deriv-com/ui'),
    useDevice: jest.fn(),
}));
// The chat connects only once it is opened, which these tests don't do; this stands in for its server all the same.
jest.mock('@/utils/social-chat/firebase-backend', () => ({
    createFirebaseBackend: () => ({
        connect: async () => 'me',
        send: async () => undefined,
        edit: async () => undefined,
        remove: async () => undefined,
        react: async () => undefined,
        setTyping: async () => undefined,
        getProfile: async () => null,
        saveProfile: async () => undefined,
        disconnect: () => undefined,
    }),
}));

const renderPanel = () =>
    render(
        <StoreProvider mockStore={mockStore(mock_ws as never)}>
            <RunPanel />
            <SocialChat logged_in floating />
        </StoreProvider>
    );

describe('the community chat bubble and the Run bar', () => {
    // The phone run panel's tabs scroll the open one into view, which jsdom doesn't do.
    beforeAll(() => {
        Element.prototype.scrollIntoView = jest.fn();
    });

    it('docks at the end of the Run bar on phones, clear of the page above', () => {
        (useDevice as jest.Mock).mockReturnValue({ isDesktop: false, isMobile: true, isTablet: false });
        const { container } = renderPanel();
        const bubble = screen.getByTestId('dt_social_chat_button');
        const dock = container.querySelector('.controls__buttons > .controls__chat');
        expect(dock).toContainElement(bubble);
        expect(bubble).toHaveClass('social-chat-button--docked');
    });

    it('leaves no place for it on computers, where the chat is a header icon', () => {
        (useDevice as jest.Mock).mockReturnValue({ isDesktop: true, isMobile: false, isTablet: false });
        const { container } = renderPanel();
        expect(container.querySelector('.controls__chat')).toBeNull();
    });
});
