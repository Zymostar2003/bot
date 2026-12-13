import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { completeOAuthLogin, OAuthError } from '@/utils/deriv-oauth/deriv-oauth';
import { hasOptionsAccessToken, setOptionsAccessToken } from '@/utils/options-trading/options-auth';
import { Localize, localize } from '@deriv-com/translations';
import './oauth-callback.scss';

// One exchange per callback URL, so a re-run effect (React StrictMode) can't spend the code twice.
const exchanges = new Map<string, ReturnType<typeof completeOAuthLogin>>();

// Redirect target for the new Deriv login (DERIV_OAUTH_REDIRECT_URI must point here: /oauth/callback).
// The legacy login keeps using /callback.
const OAuthCallback = () => {
    const location = useLocation();
    const navigate = useNavigate();
    const [error, setError] = React.useState('');

    React.useEffect(() => {
        const { search } = location;
        if (!exchanges.has(search)) exchanges.set(search, completeOAuthLogin(search));
        let is_active = true;
        exchanges
            .get(search)!
            .then(({ access_token, expires_in, return_to }) => {
                if (!is_active) return;
                setOptionsAccessToken(access_token, expires_in);
                // Client-side navigation keeps the in-memory token; `replace` drops the code from history.
                // The app's stores don't exist on this route; the main page picks its tab from the hash.
                navigate(return_to, { replace: true });
            })
            .catch((e: unknown) => {
                if (!is_active) return;
                // Back here after the login already worked in this tab (a reload or the Back button):
                // the spent link can't log in again, but there's nothing to fix, so go to the app.
                if (hasOptionsAccessToken()) {
                    navigate('/', { replace: true });
                    return;
                }
                setError(e instanceof OAuthError ? e.message : localize('Login failed. Please try again.'));
            });
        return () => {
            is_active = false;
        };
    }, [location, navigate]);

    return (
        <div className='oauth-callback'>
            {error ? (
                <>
                    <p className='oauth-callback__error' role='alert'>
                        {error}
                    </p>
                    <button
                        type='button'
                        className='oauth-callback__button'
                        onClick={() => navigate('/', { replace: true })}
                    >
                        <Localize i18n_default_text='Back to the app' />
                    </button>
                </>
            ) : (
                <p>
                    <Localize i18n_default_text='Signing you in…' />
                </p>
            )}
        </div>
    );
};

export default OAuthCallback;
