import { Component, type ReactNode } from "react";

/**
 * Around a page that loads as a chunk of its own (ui/chunks.ts): if it still
 * fails to load, or to draw, say so and offer a reload, instead of leaving
 * the page blank.
 */
export class ChunkBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page page-narrow chunk-failed" role="alert">
        <p>This page could not be shown. The connection or the site may have dropped for a moment; reloading usually brings it back.</p>
        <button type="button" className="btn btn-gold" onClick={() => { location.reload(); }}>Reload</button>
      </div>
    );
  }
}
