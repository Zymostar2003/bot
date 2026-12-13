import React from 'react';
import { useRouteError } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import { bootDismiss } from '@/utils/boot-progress';
import { handleChunkFailure, isChunkLoadError, TChunkFailureOutcome } from '@/utils/chunk-reload';
import { localize } from '@deriv-com/translations';

// Replaces React Router's default "Unexpected Application Error!" page. A chunk that fails to load almost always
// means a new version was deployed while this page ran the old one, so reload once to pick the new version up.
// Without a connection it waits instead: the page refreshes by itself once the connection is back.
const RouteError = () => {
    const error = useRouteError();
    const is_chunk_error = isChunkLoadError(error);
    const [outcome, setOutcome] = React.useState<TChunkFailureOutcome | 'checking' | null>(
        is_chunk_error ? 'checking' : null
    );

    React.useEffect(() => {
        if (!is_chunk_error) {
            bootDismiss();
            return;
        }
        let is_mounted = true;
        handleChunkFailure().then(result => {
            if (is_mounted) setOutcome(result);
        });
        return () => {
            is_mounted = false;
        };
    }, [is_chunk_error]);

    if (outcome === 'checking' || outcome === 'reloading') {
        return <ChunkLoader message={localize('Updating to the latest version…')} />;
    }

    let message = localize('Something went wrong. Please reload the page.');
    if (outcome === 'offline') {
        message = localize("You're offline. This page reloads by itself once your connection is back.");
    } else if (is_chunk_error) {
        message = localize('The app could not load. Please check your connection and reload.');
    }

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
            <p style={{ margin: 0, fontSize: '1.6rem' }}>{message}</p>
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
