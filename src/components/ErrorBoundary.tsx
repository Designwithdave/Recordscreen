import { Component, ErrorInfo, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // In production, console is dropped — this is a no-op.
    // Wire to your error reporting service here if needed.
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            height: "100vh",
            background: "var(--bg-primary)",
            color: "var(--text-primary)",
            fontFamily: "sans-serif",
            gap: "12px",
          }}
        >
          <p style={{ fontSize: 18, margin: 0 }}>Something went wrong.</p>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>
            {this.state.error?.message}
          </p>
          <button
            onClick={() => this.setState({ hasError: false, error: null })}
            style={{
              marginTop: 8,
              padding: "8px 20px",
              background: "var(--panel-bg)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-color)",
              borderRadius: 0,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
