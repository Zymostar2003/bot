import { standalone_routes } from '../../routes/routes';
import { AFFILIATE_SIGNUP_URL, redirectToSignUp } from '../login';

describe('Sign up', () => {
    it('opens the affiliate sign-up link in a new tab', () => {
        const open = jest.spyOn(window, 'open').mockImplementation(() => null);
        redirectToSignUp();
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith('https://t.deriv.link?t=ZMA2XTB4N2ML', '_blank', 'noopener');
        open.mockRestore();
    });

    it('is also the sign-up route', () => {
        expect(standalone_routes.signup).toBe(AFFILIATE_SIGNUP_URL);
    });
});
