import React from 'react';
import PropTypes from 'prop-types';
import { isChunkLoadError, reloadForNewVersion } from '@/utils/chunk-reload';
import ErrorComponent from './index';

class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }

    componentDidCatch = (error, info) => {
        if (window.TrackJS) window.TrackJS.console.log(this.props.root_store);
        // A chunk that fails to load means a new version was deployed while this page ran the old one: reload
        // once to pick it up (utils/chunk-reload.ts) instead of showing the error.
        if (isChunkLoadError(error) && reloadForNewVersion()) return;

        this.setState({
            hasError: true,
            error,
            info,
        });
    };
    render = () => (this.state.hasError ? <ErrorComponent should_show_refresh={true} /> : this.props.children);
}

ErrorBoundary.propTypes = {
    root_store: PropTypes.object,
    children: PropTypes.oneOfType([PropTypes.string, PropTypes.arrayOf(PropTypes.node), PropTypes.node]),
};

export default ErrorBoundary;
