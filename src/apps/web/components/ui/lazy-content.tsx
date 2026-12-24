import { Component, type ReactNode, Suspense } from "react";

interface LazyContentProps {
  readonly failed: ReactNode;
  readonly children: ReactNode;
}

export class LazyContent extends Component<
  LazyContentProps,
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      this.props.failed
    ) : (
      <Suspense fallback={null}>{this.props.children}</Suspense>
    );
  }
}
