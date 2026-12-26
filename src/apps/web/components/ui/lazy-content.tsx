import { Component, lazy, type ReactNode, Suspense, useState } from "react";

type Screen<Props> = (props: Props) => ReactNode;

const loads: (() => Promise<unknown>)[] = [];

export function lazyScreen<Props extends object, Loaded extends Screen<Props>>(
  load: () => Promise<{ readonly default: Loaded & Screen<Props> }>,
) {
  let loaded: Screen<Props> | undefined;
  const start = async () => {
    const module = await load();
    loaded = module.default;
    return module;
  };
  const Loading = lazy(start) as unknown as Screen<Props>;
  loads.push(start);
  function LazyScreen(props: Props) {
    const [Shown] = useState(() => loaded ?? Loading);
    return <Shown {...props} />;
  }
  return Object.assign(LazyScreen, {
    loadAhead: () => void start().catch(() => undefined),
  });
}

export async function loadScreensAhead() {
  for (const load of loads) {
    await idle();
    await load().catch(() => undefined);
  }
}

function idle() {
  return new Promise<void>((resolve) => {
    if ("requestIdleCallback" in window) requestIdleCallback(() => resolve());
    else setTimeout(resolve);
  });
}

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
