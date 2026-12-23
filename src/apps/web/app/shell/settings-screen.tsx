import { Component, type ReactNode, Suspense } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

interface SettingsScreenProps {
  readonly close: () => void;
  readonly children: ReactNode;
}

export class SettingsScreen extends Component<
  SettingsScreenProps,
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <SettingsUnavailable close={this.props.close} />
    ) : (
      <Suspense fallback={null}>{this.props.children}</Suspense>
    );
  }
}

function SettingsUnavailable({ close }: { readonly close: () => void }) {
  const { connected } = useEnvironment();
  return (
    <main
      aria-label="Settings"
      className="flex h-full flex-col items-center justify-center gap-3 bg-repository p-6 text-center"
    >
      <p role="alert" className="text-body text-muted-foreground">
        {connected
          ? "Settings didn't load."
          : "Settings can't load while the server is offline."}
      </p>
      <Button
        autoFocus
        variant="outline"
        onClick={connected ? () => window.location.reload() : close}
      >
        {connected ? "Reload" : "Close"}
      </Button>
    </main>
  );
}
