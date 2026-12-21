import { getStaticUrl } from '../url';

export const redirectToSignUp = () => {
    window.open(getStaticUrl('/signup/'));
};
