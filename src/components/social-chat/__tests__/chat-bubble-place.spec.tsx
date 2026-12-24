import { act, render, screen } from '@testing-library/react';
import {
    ChatBubbleDock,
    hideChatBubble,
    useChatBubbleDock,
    useHideChatBubble,
    useIsChatBubbleHidden,
} from '../chat-bubble-place';

const Hidden = () => <p>{useIsChatBubbleHidden() ? 'hidden' : 'shown'}</p>;
const Hider = ({ hide }: { hide?: boolean }) => {
    useHideChatBubble(hide);
    return null;
};
const Dock = () => <p>dock: {useChatBubbleDock()?.className ?? 'none'}</p>;

describe('where the chat bubble goes on phones', () => {
    it('docks in the newest bar on screen, and back in the one before when that goes', () => {
        render(<Dock />);
        expect(screen.getByText('dock: none')).toBeInTheDocument();
        const first = render(<ChatBubbleDock className='run-bar' />);
        expect(screen.getByText('dock: run-bar')).toBeInTheDocument();
        const second = render(<ChatBubbleDock className='other-bar' />);
        expect(screen.getByText('dock: other-bar')).toBeInTheDocument();
        second.unmount();
        expect(screen.getByText('dock: run-bar')).toBeInTheDocument();
        first.unmount();
        expect(screen.getByText('dock: none')).toBeInTheDocument();
    });

    it('stays hidden until every screen that hid it is gone', () => {
        render(<Hidden />);
        expect(screen.getByText('shown')).toBeInTheDocument();
        let first: () => void = () => undefined;
        let second: () => void = () => undefined;
        act(() => {
            first = hideChatBubble();
            second = hideChatBubble();
        });
        expect(screen.getByText('hidden')).toBeInTheDocument();
        act(() => first());
        expect(screen.getByText('hidden')).toBeInTheDocument();
        // Showing it twice from the same screen doesn't show it while another still hides it.
        act(() => first());
        expect(screen.getByText('hidden')).toBeInTheDocument();
        act(() => second());
        expect(screen.getByText('shown')).toBeInTheDocument();
    });

    it('hides it while a screen asks and is on screen', () => {
        render(<Hidden />);
        const { rerender, unmount } = render(<Hider hide />);
        expect(screen.getByText('hidden')).toBeInTheDocument();
        rerender(<Hider hide={false} />);
        expect(screen.getByText('shown')).toBeInTheDocument();
        rerender(<Hider hide />);
        expect(screen.getByText('hidden')).toBeInTheDocument();
        unmount();
        expect(screen.getByText('shown')).toBeInTheDocument();
    });
});
