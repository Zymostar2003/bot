import React from 'react';
import { useRouteError } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import { isChunkLoadError, reloadForNewVersion } from '@/utils/chunk-reload';
import { localize } from '@deriv-com/translations';

// Replaces React Router's default "Unexpected Application Error!" page. A chunk that fails to load almost always
// means a new version was deployed while this page ran the old one, so reload once to pick the new version up.
const RouteError = () => {
    const error = useRouteError();
    const is_chunk_error = isChunkLoadError(error);
    const [is_reloading, setIsReloading] = React.useState(is_chunk_error);

    React.useEffect(() => {
        if (is_chunk_error && !reloadForNewVersion()) setIsReloading(false);
    }, [is_chunk_error]);

    if (is_reloading) return <ChunkLoader message={localize('Updating to the latest version…')} />;

    return (
        <div
            role='alert'
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '1.6rem',
                minHeight: '100vh',
                padding: '2.4rem',
                textAlign: 'center',
                fontFamily: 'inherit',
            }}
        >
            <p style={{ margin: 0, fontSize: '1.6rem' }}>
                {is_chunk_error
                    ? localize('The app could not load. Please check your connection and reload.')
                    : localize('Something went wrong. Please reload the page.')}
            </p>
            <button
                type='button'
                onClick={() => window.location.reload()}
                style={{
                    padding: '1rem 2.4rem',
                    border: 'none',
                    borderRadius: '0.8rem',
                    background: '#ff444f',
                    color: '#fff',
                    fontSize: '1.4rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                }}
            >
                {localize('Reload')}
            </button>
        </div>
    );
};

export default RouteError;
