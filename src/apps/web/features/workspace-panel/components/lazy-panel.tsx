import type { ReactNode } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { LazyContent } from "#web/components/ui/lazy-content.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

export function LazyPanel({ children }: { readonly children: ReactNode }) {
  return <LazyContent failed={<PanelUnavailable />}>{children}</LazyContent>;
}

function PanelUnavailable() {
  const { connected } = useEnvironment();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p role="alert" className="text-body text-muted-foreground">
        {connected
          ? "This tab didn't load."
          : "This tab can't load while the server is offline."}
      </p>
      {connected ? (
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload
        </Button>
      ) : null}
    </div>
  );
}
