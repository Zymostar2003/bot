// Every Sign up button sends new users through the site owner's Deriv affiliate link, so the accounts they open are
// credited to that affiliate.
export const AFFILIATE_SIGNUP_URL = 'https://t.deriv.link?t=ZMA2XTB4N2ML';

export const redirectToSignUp = () => {
    window.open(AFFILIATE_SIGNUP_URL, '_blank', 'noopener');
};
