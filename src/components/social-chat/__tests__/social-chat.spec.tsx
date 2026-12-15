import { socialChat } from '@/utils/social-chat/chat-store';
import type { TChatBackend, TChatMessage } from '@/utils/social-chat/types';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SocialChat from '../social-chat';

jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ client: { account_settings: { first_name: 'Ann' } } }),
}));

const mockSent: { uid: string; name: string; text: string }[] = [];
let mockPush: (messages: TChatMessage[]) => void = () => undefined;
jest.mock('@/utils/social-chat/firebase-backend', () => ({
    createFirebaseBackend: (): TChatBackend => ({
        connect: async ({ onMessages, onOnline }) => {
            mockPush = onMessages;
            onOnline(3);
            return 'me';
        },
        send: async m => {
            mockSent.push(m);
        },
        remove: async () => undefined,
        disconnect: () => undefined,
    }),
}));

const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

describe('SocialChat', () => {
    afterEach(() => {
        act(() => socialChat.setLoggedIn(false));
        localStorage.clear();
    });

    it('shows no chat icon to logged-out visitors', () => {
        render(<SocialChat logged_in={false} />);
        expect(screen.queryByTestId('dt_social_chat_button')).not.toBeInTheDocument();
    });

    it('opens the chat, asks for a name, then sends and shows messages', async () => {
        render(<SocialChat logged_in />);
        fireEvent.click(screen.getByTestId('dt_social_chat_button'));
        await flush();
        expect(screen.getByTestId('dt_social_chat')).toBeInTheDocument();
        expect(screen.getByText('3 online')).toBeInTheDocument();

        const name = screen.getByLabelText('Pick the name others will see') as HTMLInputElement;
        expect(name.value).toBe('Ann');
        fireEvent.click(screen.getByRole('button', { name: 'Join the chat' }));

        act(() => mockPush([{ id: 'a', uid: 'bob', name: 'Bob', text: 'Even looks strong on V50', ts: Date.now() }]));
        expect(screen.getByText('Even looks strong on V50')).toBeInTheDocument();
        expect(screen.getByText('Bob')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Agreed' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        await flush();
        expect(mockSent).toEqual([{ uid: 'me', name: 'Ann', text: 'Agreed' }]);
        expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
    });

    it('floats the icon on phones and hides it while the chat is open', async () => {
        const { container } = render(<SocialChat logged_in floating />);
        const bubble = screen.getByTestId('dt_social_chat_button');
        expect(container).not.toContainElement(bubble);
        expect(bubble).toHaveClass('social-chat-button--floating');
        fireEvent.click(bubble);
        await flush();
        expect(screen.queryByTestId('dt_social_chat_button')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.getByTestId('dt_social_chat_button')).toBeInTheDocument();
    });

    it('shows a badge for messages that arrive while the chat is closed', async () => {
        render(<SocialChat logged_in />);
        fireEvent.click(screen.getByTestId('dt_social_chat_button'));
        await flush();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        act(() => mockPush([{ id: 'b', uid: 'eve', name: 'Eve', text: 'hi', ts: Date.now() + 1000 }]));
        expect(screen.getByTestId('dt_social_chat_button')).toHaveTextContent('1');
    });
});
