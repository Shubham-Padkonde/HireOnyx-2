import { Component } from 'react';

export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-[60dvh] flex flex-col items-center justify-center px-margin-page py-10 text-center">
          <span className="material-symbols-outlined text-[3rem] text-border-strong mb-4" aria-hidden="true">warning</span>
          <h1 className="font-bold text-[1.375rem] text-text-primary mb-2">
            Something went wrong
          </h1>
          <p className="text-text-secondary text-body-base mb-8 max-w-md">
            An unexpected error occurred. Refresh the page to continue.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2.5 bg-primary-container text-white text-button-text font-medium rounded-lg hover:opacity-90 transition-opacity"
          >
            Refresh page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
