"use client";

import { Component, type ReactNode } from "react";

import { Button } from "@tara/ui/ui/button";

/** Keeps one Orbit app's crash inside its own panel, so the chat and the other open apps carry on. */
export class AppBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-muted-foreground">This app stopped working. The rest of Tara is fine.</p>
      <Button type="button" variant="outline" className="h-10" onClick={() => this.setState({ failed: false })}>Try again</Button>
    </div>;
  }
}
