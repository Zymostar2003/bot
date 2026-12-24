import { socialChat } from '@/utils/social-chat/chat-store';
import type { TChatBackend, TChatMessage, TChatReactions, TChatTyping } from '@/utils/social-chat/types';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ChatBubbleDock, hideChatBubble } from '../chat-bubble-place';
import SocialChat from '../social-chat';

// The shared mock leaves {{placeholders}} in localize(); fill them in like the real one does.
jest.mock('@deriv-com/translations', () => ({
    ...jest.requireActual('@deriv-com/translations'),
    localize: (text: string, values?: Record<string, unknown>) =>
        text.replace(/\{\{(\w+)\}\}/g, (match, key) => String(values?.[key] ?? match)),
}));

let mockTrades: { type: string; data: Record<string, unknown> }[] = [];
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: { account_settings: { first_name: 'Ann' } },
        transactions: { transactions: mockTrades },
    }),
}));

const mockSent: Parameters<TChatBackend['send']>[0][] = [];
const mockCalls: string[] = [];
let mockPush: (messages: TChatMessage[]) => void = () => undefined;
let mockReactions: (reactions: TChatReactions) => void = () => undefined;
let mockTyping: (typing: TChatTyping) => void = () => undefined;
jest.mock('@/utils/social-chat/firebase-backend', () => ({
    createFirebaseBackend: (): TChatBackend => ({
        connect: async ({ onMessages, onOnline, onReactions, onTyping }) => {
            mockPush = onMessages;
            mockReactions = r => onReactions?.(r);
            mockTyping = t => onTyping?.(t);
            onOnline(['me', 'bob', 'eve']);
            return 'me';
        },
        send: async m => {
            mockSent.push(m);
        },
        edit: async (id, text) => {
            mockCalls.push(`edit ${id} ${text}`);
        },
        remove: async id => {
            mockCalls.push(`remove ${id}`);
        },
        react: async (id, kind, on) => {
            mockCalls.push(`react ${id} ${kind} ${on}`);
        },
        setTyping: async () => undefined,
        getProfile: async uid =>
            uid === 'bob'
                ? { uid, name: 'Bob', bio: 'Digits trader', market: 'Volatility 75', color: 2, joined: 1 }
                : null,
        saveProfile: async p => {
            mockCalls.push(`profile ${p.name} ${p.bio} ${p.color}`);
        },
        disconnect: () => undefined,
    }),
}));

const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

describe('SocialChat', () => {
    afterEach(() => {
        act(() => socialChat.setLoggedIn(false));
        localStorage.clear();
        mockSent.length = 0;
        mockCalls.length = 0;
        mockTrades = [];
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
        expect(mockSent).toEqual([expect.objectContaining({ uid: 'me', name: 'Ann', text: 'Agreed' })]);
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

    it('docks the bubble at the end of the Run bar on phones while there is one', async () => {
        const bar = render(
            <div data-testid='run-bar'>
                <ChatBubbleDock />
            </div>
        );
        render(<SocialChat logged_in floating />);
        const bubble = screen.getByTestId('dt_social_chat_button');
        expect(screen.getByTestId('run-bar')).toContainElement(bubble);
        expect(bubble).toHaveClass('social-chat-button--floating', 'social-chat-button--docked');
        // Open, the chat covers the screen, Run bar and all; closed, the bubble is back in the bar.
        fireEvent.click(bubble);
        await flush();
        expect(screen.queryByTestId('dt_social_chat_button')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.getByTestId('run-bar')).toContainElement(screen.getByTestId('dt_social_chat_button'));
        // A tab without the Run bar: floating in the corner.
        bar.unmount();
        expect(document.body).toContainElement(screen.getByTestId('dt_social_chat_button'));
        expect(screen.getByTestId('dt_social_chat_button')).not.toHaveClass('social-chat-button--docked');
    });

    it('lets a screen whose own buttons fill the corner hide the bubble on phones, but not the desktop icon', () => {
        const { rerender } = render(<SocialChat logged_in floating />);
        expect(screen.getByTestId('dt_social_chat_button')).toBeInTheDocument();
        let show: () => void = () => undefined;
        act(() => {
            show = hideChatBubble();
        });
        expect(screen.queryByTestId('dt_social_chat_button')).not.toBeInTheDocument();
        rerender(<SocialChat logged_in />);
        expect(screen.getByTestId('dt_social_chat_button')).toBeInTheDocument();
        rerender(<SocialChat logged_in floating />);
        act(() => show());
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

    const openWith = async (messages: TChatMessage[]) => {
        localStorage.setItem('social_chat_name', 'Ann');
        render(<SocialChat logged_in />);
        fireEvent.click(screen.getByTestId('dt_social_chat_button'));
        await flush();
        act(() => mockPush(messages));
    };

    it('reacts, replies, edits and deletes for everyone from a message', async () => {
        const now = Date.now();
        await openWith([
            { id: 'a', uid: 'bob', name: 'Bob', text: 'Over 3 looks good', ts: now - 1000, color: 2 },
            { id: 'b', uid: 'me', name: 'Ann', text: 'Trying it', ts: now },
        ]);
        fireEvent.click(screen.getByRole('button', { name: /Message from Bob/ }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'React 🔥' }));
        await flush();
        expect(mockCalls).toContain('react a fire true');
        act(() => mockReactions({ a: { fire: ['me', 'eve'] } }));
        expect(screen.getByRole('button', { name: '🔥 2' })).toHaveAttribute('aria-pressed', 'true');

        // Others' messages: no edit or delete.
        fireEvent.click(screen.getByRole('button', { name: /Message from Bob/ }));
        expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));
        expect(screen.getByText('Replying to Bob')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Same here' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        await flush();
        expect(mockSent[0]).toMatchObject({ text: 'Same here', reply: { id: 'a', name: 'Bob' } });

        fireEvent.click(screen.getByRole('button', { name: /Message from You/ }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
        const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
        expect(box.value).toBe('Trying it');
        fireEvent.change(box, { target: { value: 'Trying it now' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        await flush();
        expect(mockCalls).toContain('edit b Trying it now');

        fireEvent.click(screen.getByRole('button', { name: /Message from You/ }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }));
        expect(screen.getByText('Delete message?')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for everyone' }));
        await flush();
        expect(mockCalls).toContain('remove b');
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('opens the message menu on tap and hold, like WhatsApp, and deletes for me', async () => {
        await openWith([
            { id: 'a', uid: 'bob', name: 'Bob', text: 'Over 3 looks good', ts: Date.now() - 1000 },
            { id: 'b', uid: 'me', name: 'Ann', text: 'Mine', ts: Date.now() },
        ]);
        jest.useFakeTimers();
        try {
            const bubble = screen.getByRole('button', { name: /Message from Bob/ });
            // A short touch that moves (scrolling) opens nothing.
            fireEvent.touchStart(bubble, { touches: [{ clientX: 10, clientY: 100 }] });
            fireEvent.touchMove(bubble, { touches: [{ clientX: 10, clientY: 140 }] });
            act(() => jest.advanceTimersByTime(600));
            fireEvent.touchEnd(bubble);
            expect(screen.queryByRole('menu')).not.toBeInTheDocument();

            // Holding still opens the menu; the click as the finger lifts doesn't close it.
            fireEvent.touchStart(bubble, { touches: [{ clientX: 10, clientY: 100 }] });
            act(() => jest.advanceTimersByTime(500));
            fireEvent.touchEnd(bubble);
            fireEvent.click(bubble);
            expect(screen.getByRole('menu', { name: 'Message options' })).toBeInTheDocument();
        } finally {
            jest.useRealTimers();
        }
        // Someone else's message: Reply, Copy and Delete for me, no Edit or Delete for everyone.
        expect(screen.getByRole('menuitem', { name: /Copy/ })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: /Edit/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }));
        expect(screen.queryByRole('menuitem', { name: 'Delete for everyone' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for me' }));
        expect(screen.queryByText('Over 3 looks good')).not.toBeInTheDocument();
        expect(mockCalls.filter(c => c.startsWith('remove'))).toEqual([]);
        expect(JSON.parse(localStorage.getItem('social_chat_hidden') ?? '[]')).toEqual(['a']);
        // It stays hidden when the room sends the messages again.
        act(() =>
            mockPush([
                { id: 'a', uid: 'bob', name: 'Bob', text: 'Over 3 looks good', ts: Date.now() - 1000 },
                { id: 'b', uid: 'me', name: 'Ann', text: 'Mine', ts: Date.now() },
            ])
        );
        expect(screen.queryByText('Over 3 looks good')).not.toBeInTheDocument();

        // Right click (or the phone's own long-press menu) opens it too; own messages can be deleted either way.
        fireEvent.contextMenu(screen.getByRole('button', { name: /Message from You/ }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Delete/ }));
        expect(screen.getByRole('menuitem', { name: 'Delete for everyone' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel' }));
        expect(screen.getByRole('menuitem', { name: /Reply/ })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('copies a message from its menu', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        await openWith([{ id: 'a', uid: 'bob', name: 'Bob', text: 'Digit 7 is hot', ts: Date.now() }]);
        fireEvent.click(screen.getByRole('button', { name: /Message from Bob/ }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Copy/ }));
        await flush();
        expect(writeText).toHaveBeenCalledWith('Digit 7 is hot');
        expect(screen.getByRole('status')).toHaveTextContent('Message copied');
    });

    it('shows who is typing, profiles, and edits your own profile', async () => {
        await openWith([{ id: 'a', uid: 'bob', name: 'Bob', text: 'hi', ts: Date.now(), color: 2 }]);
        act(() => mockTyping({ bob: { name: 'Bob', ts: 1 } }));
        expect(screen.getByText('Bob is typing…')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Profile of Bob' }));
        await flush();
        expect(screen.getByText('Digits trader')).toBeInTheDocument();
        expect(screen.getByText('Volatility 75')).toBeInTheDocument();
        expect(screen.getByText('Online now')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));

        fireEvent.click(screen.getByRole('button', { name: 'Your profile' }));
        fireEvent.change(screen.getByLabelText('About you'), { target: { value: 'Rise/Fall fan' } });
        fireEvent.click(screen.getByRole('radio', { name: 'Colour 5' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
        await flush();
        expect(mockCalls).toContain('profile Ann Rise/Fall fan 4');
        expect(screen.queryByLabelText('About you')).not.toBeInTheDocument();
    });

    it('refuses a link with a clear message', async () => {
        await openWith([]);
        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'free signals at www.win.com' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send' }));
        await flush();
        expect(screen.getByRole('alert')).toHaveTextContent("Links aren't allowed in the chat.");
        expect(mockSent).toEqual([]);
    });

    it('replies when a message is swiped right, and explains a refused saved name', async () => {
        await openWith([{ id: 'a', uid: 'bob', name: 'Bob', text: 'Rise on V75', ts: Date.now() }]);
        expect(screen.getByText(/Swipe a message right to reply/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
        expect(screen.queryByText(/Swipe a message right to reply/)).not.toBeInTheDocument();

        const bubble = screen.getByRole('button', { name: /Message from Bob/ });
        fireEvent.touchStart(bubble, { touches: [{ clientX: 10, clientY: 100 }] });
        fireEvent.touchMove(bubble, { touches: [{ clientX: 90, clientY: 104 }] });
        fireEvent.touchEnd(bubble);
        expect(screen.getByText('Replying to Bob')).toBeInTheDocument();

        // Scrolling up and down is not a swipe.
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.touchStart(bubble, { touches: [{ clientX: 10, clientY: 100 }] });
        fireEvent.touchMove(bubble, { touches: [{ clientX: 30, clientY: 200 }] });
        fireEvent.touchEnd(bubble);
        expect(screen.queryByText('Replying to Bob')).not.toBeInTheDocument();
    });

    it('asks for a new name when the saved one looks like a web address', async () => {
        localStorage.setItem('social_chat_name', 'profits.co.ke');
        render(<SocialChat logged_in />);
        fireEvent.click(screen.getByTestId('dt_social_chat_button'));
        await flush();
        expect(screen.getByText(/"profits.co.ke" looks like a web address/)).toBeInTheDocument();
        const box = screen.getByLabelText('Pick the name others will see');
        fireEvent.change(box, { target: { value: 'site.com' } });
        expect(screen.getByRole('button', { name: 'Join the chat' })).toBeDisabled();
        fireEvent.change(box, { target: { value: 'Profits KE' } });
        fireEvent.click(screen.getByRole('button', { name: 'Join the chat' }));
        await flush();
        expect(screen.getByLabelText('Message')).toBeInTheDocument();
    });

    it('starts a Rise/Fall poll and votes on it', async () => {
        await openWith([]);
        fireEvent.click(screen.getByRole('button', { name: 'Polls and trade cards' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Rise\/Fall poll/ }));
        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'V75 next 5 ticks?' } });
        fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
        await flush();
        expect(mockSent[0]).toMatchObject({ text: '🗳️ Poll: V75 next 5 ticks?' });

        act(() => mockPush([{ id: 'p', uid: 'bob', name: 'Bob', text: '🗳️ Poll: V75 next 5 ticks?', ts: Date.now() }]));
        expect(screen.getByText('No votes yet. Tap Rise or Fall.')).toBeInTheDocument();
        act(() => mockReactions({ p: { up: ['bob', 'eve'], down: ['zed'] } }));
        expect(screen.getByText('V75 next 5 ticks?')).toBeInTheDocument();
        expect(screen.getByText('3 votes · 67% say Rise')).toBeInTheDocument();
        // The room mood in the header counts the votes too.
        expect(screen.getByText('67% bullish')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Vote Fall (1)' }));
        await flush();
        expect(mockCalls).toContain('react p down true');
        // Voting is not opening the message's menu.
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('shares a picked bot trade as a receipt, and the session results', async () => {
        mockTrades = [
            {
                type: 'contract',
                data: {
                    is_completed: true,
                    profit: 0.95,
                    currency: 'USD',
                    underlying: 'R_75',
                    contract_type: 'DIGITOVER',
                    barrier: '3',
                    buy_price: 1,
                    tick_count: 1,
                    entry_tick: '1234.56',
                    exit_tick: '1234.78',
                    transaction_ids: { buy: 5551234 },
                },
            },
            { type: 'divider', data: {} },
            { type: 'contract', data: { is_completed: true, profit: -1, currency: 'USD', display_name: 'Step Index' } },
        ];
        await openWith([]);
        fireEvent.click(screen.getByRole('button', { name: 'Polls and trade cards' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Share a trade/ }));
        // Both trades are listed; the market name comes from its symbol when the trade has none.
        expect(screen.getByText('Step Index')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Volatility 75 Index/ }));
        await flush();
        expect(mockSent[0].text).toBe(
            '🏆 Won +0.95 USD · Volatility 75 Index · Over 3 · Stake 1.00 · Payout 1.95 · Ticks 1 · Entry 1234.56 · Exit 1234.78 · Ref 5551234'
        );
        act(() => mockPush([{ id: 't', uid: 'me', name: 'Ann', text: mockSent[0].text, ts: Date.now() }]));
        expect(screen.getByText('Won')).toBeInTheDocument();
        expect(screen.getByText('+0.95 USD')).toBeInTheDocument();
        expect(screen.getByText('5551234')).toBeInTheDocument();
        expect(screen.getByText('1.95 USD')).toBeInTheDocument();

        // Sharing again within 2 seconds is refused by the rate limit, so wait it out.
        await act(() => new Promise(resolve => setTimeout(resolve, 2100)));
        fireEvent.click(screen.getByRole('button', { name: 'Polls and trade cards' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Share my session results/ }));
        await flush();
        expect(mockSent[1].text).toBe('📊 Session · 2 trades · 1W 1L · 50% · -0.05 USD');
    });

    it('shares all trades at once as one list card', async () => {
        mockTrades = [
            {
                type: 'contract',
                data: {
                    is_completed: true,
                    profit: 0.81,
                    currency: 'USD',
                    underlying: '1HZ25V',
                    contract_type: 'PUT',
                    transaction_ids: { buy: 2 },
                },
            },
            {
                type: 'contract',
                data: {
                    is_completed: true,
                    profit: -1,
                    currency: 'USD',
                    underlying: '1HZ25V',
                    contract_type: 'PUT',
                    transaction_ids: { buy: 1 },
                },
            },
        ];
        await openWith([]);
        fireEvent.click(screen.getByRole('button', { name: 'Polls and trade cards' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Share a trade/ }));
        fireEvent.click(screen.getByRole('button', { name: /Share all 2 trades/ }));
        await flush();
        expect(mockSent[0].text).toBe(
            '📋 Trades · 2 · 1W 1L · -0.19 USD\n+0.81 · 1HZ25V · Fall · 2\n-1.00 · 1HZ25V · Fall · 1'
        );
        act(() => mockPush([{ id: 'l', uid: 'me', name: 'Ann', text: mockSent[0].text, ts: Date.now() }]));
        expect(screen.getByText('2 trades')).toBeInTheDocument();
        expect(screen.getByText('-0.19 USD')).toBeInTheDocument();
        expect(screen.getAllByText('Volatility 25 (1s) Index')).toHaveLength(2);
        expect(screen.getByText('Fall · #2')).toBeInTheDocument();
    });

    it('explains trade cards before any bot has run', async () => {
        await openWith([]);
        fireEvent.click(screen.getByRole('button', { name: 'Polls and trade cards' }));
        expect(screen.getByRole('menuitem', { name: /Share a trade/ })).toBeDisabled();
        expect(screen.getByText('Run a bot to share your trade results here.')).toBeInTheDocument();
    });

    it('suggests names after @, highlights mentions and filters by #tag', async () => {
        await openWith([
            { id: 'a', uid: 'bob', name: 'Bob', text: 'Over 3 on #V75 @Ann', ts: Date.now() - 2000 },
            { id: 'b', uid: 'eve', name: 'Eve', text: 'Rise on V10', ts: Date.now() - 1000 },
        ]);
        expect(screen.getByText('@Ann')).toHaveClass('social-chat__mention--me');

        fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'thanks @b' } });
        fireEvent.click(screen.getByRole('option', { name: '@Bob' }));
        expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('thanks @Bob ');

        fireEvent.click(screen.getByRole('button', { name: 'Show messages with #V75' }));
        expect(screen.getByLabelText('Search')).toHaveValue('#V75');
        expect(screen.queryByText('Rise on V10')).not.toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'nothing' } });
        expect(screen.getByText('No messages match “nothing”.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
        expect(screen.getByText('Rise on V10')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Mute new messages' }));
        expect(screen.getByRole('button', { name: 'Turn sound on' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('fits the chat above the phone keyboard', async () => {
        const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 });
        Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
        const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
            cb(0);
            return 0;
        });
        try {
            await openWith([]);
            const panel = screen.getByTestId('dt_social_chat');
            expect(panel.style.getPropertyValue('--social-chat-height')).toBe('800px');
            // The keyboard opens: the visible part of the page is 400px high and scrolled down by 120px.
            Object.assign(viewport, { height: 400, offsetTop: 120 });
            act(() => {
                viewport.dispatchEvent(new Event('resize'));
            });
            expect(panel.style.getPropertyValue('--social-chat-height')).toBe('400px');
            expect(panel.style.getPropertyValue('--social-chat-top')).toBe('120px');
        } finally {
            frame.mockRestore();
            delete (window as { visualViewport?: unknown }).visualViewport;
        }
    });
});
