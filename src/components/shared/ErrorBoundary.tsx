import { Component, ErrorInfo, ReactNode } from 'react';
import { AppStructuredError, createStructuredError, safeLog } from '../../core/errors';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  capturedError: AppStructuredError | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    capturedError: null,
  };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return {
      capturedError: createStructuredError({
        code: 'INTERNAL_ERROR',
        httpStatus: 500,
        safeMessage:
          'A view rendering error occurred. Sensitive records were not exposed.',
        retryable: true,
      }),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    safeLog({
      level: 'error',
      event: 'react_error_boundary_caught',
      correlationId: this.state.capturedError?.correlationId,
      context: {
        errorName: error.name,
        componentStackLength: info.componentStack?.length ?? 0,
      },
    });
  }

  handleReset = () => {
    this.setState({ capturedError: null });
  };

  render() {
    if (this.state.capturedError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full border border-slate-200 bg-white rounded-md p-6 space-y-4">
            <div className="text-xs font-mono text-red-700">
              [{this.state.capturedError.code} · {this.state.capturedError.correlationId}]
            </div>
            <h1 className="text-lg font-bold text-slate-900">
              Workspace Recovery Boundary
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {this.state.capturedError.safeMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors"
            >
              Reset Workspace View
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
