import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'An unexpected application error occurred.' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('SkillVault UI ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center px-6">
          <div className="max-w-lg w-full rounded-2xl border border-[#E6DFD3] bg-white p-8 shadow-sm text-center space-y-4">
            <h1 className="font-display text-2xl font-bold text-[#111B2E]">Something went wrong</h1>
            <p className="text-sm text-[#4A5568] break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[#0D7A5F] px-5 text-sm font-semibold text-white hover:bg-[#095C47]"
            >
              Reload SkillVault
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
