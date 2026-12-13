import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RefreshButton from '..';

let is_running = false;
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({ run_panel: { is_stop_button_visible: is_running } }),
}));

describe('RefreshButton', () => {
    const reload = jest.fn();
    beforeAll(() => {
        Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } });
    });
    beforeEach(() => {
        reload.mockClear();
        is_running = false;
    });

    it('refreshes the page', async () => {
        render(<RefreshButton />);
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(reload).toHaveBeenCalled();
    });

    it('asks first while a bot runs', async () => {
        is_running = true;
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
        render(<RefreshButton />);
        await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(confirm).toHaveBeenCalled();
        expect(reload).not.toHaveBeenCalled();
        confirm.mockRestore();
    });
});
