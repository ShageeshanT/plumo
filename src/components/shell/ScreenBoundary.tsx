import { Component, type ReactNode } from 'react';
import { PageError } from './PageStatus';

interface ScreenBoundaryProps {
  /** Names the view shown; moving to another view clears a failure. */
  resetKey: string;
  children: ReactNode;
}

interface ScreenBoundaryState {
  error: Error | null;
  resetKey: string;
}

/**
 * Keeps a failure in one screen inside the main area, so the sidebar stays usable:
 * the person can open another dashboard or folder, or try the screen again.
 */
export class ScreenBoundary extends Component<ScreenBoundaryProps, ScreenBoundaryState> {
  state: ScreenBoundaryState = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<ScreenBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(props: ScreenBoundaryProps, state: ScreenBoundaryState) {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <PageError
        message={`This page could not be shown: ${error.message}`}
        action={{ label: 'Try again', run: () => this.setState({ error: null }) }}
      />
    );
  }
}
