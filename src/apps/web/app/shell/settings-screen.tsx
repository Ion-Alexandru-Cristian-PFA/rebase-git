import { Component, lazy, type ReactNode, Suspense } from "react";
import { ClosableScreen } from "#web/app/shell/closable-screen.tsx";
import { Button } from "#web/components/ui/button.tsx";
import { useCatalogRepository } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { useRepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

const RepositorySettingsPage = lazy(() =>
  import("#web/features/repository-settings/repository-settings-page.tsx").then(
    (module) => ({ default: module.RepositorySettingsPage }),
  ),
);

interface SettingsBoundaryProps {
  readonly close: () => void;
  readonly children: ReactNode;
}

export function SettingsScreen({
  close,
  children,
}: {
  readonly close: () => void;
  readonly children: (close: () => void) => ReactNode;
}) {
  return (
    <ClosableScreen close={close}>
      {(closeToOpener) => (
        <SettingsBoundary close={closeToOpener}>
          {children(closeToOpener)}
        </SettingsBoundary>
      )}
    </ClosableScreen>
  );
}

class SettingsBoundary extends Component<
  SettingsBoundaryProps,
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

export function RepositorySettingsView({
  repositoryId,
  reveal,
  onClose,
  onRemoved,
}: {
  readonly repositoryId: string;
  readonly reveal: ((path: string) => Promise<void>) | undefined;
  readonly onClose: () => void;
  readonly onRemoved: () => void;
}) {
  const { environmentId } = useEnvironment();
  const repository = useCatalogRepository(repositoryId);
  const history = useRepositoryHistory(
    environmentId === undefined || repository === undefined
      ? undefined
      : {
          environmentId,
          repositoryId: repository.id,
          logicalRepositoryId: repository.logicalRepositoryId ?? repository.id,
        },
  );
  return (
    <SettingsScreen
      key={JSON.stringify([environmentId, repositoryId])}
      close={onClose}
    >
      {(close) => (
        <RepositorySettingsPage
          repositoryId={repositoryId}
          history={history}
          reveal={reveal}
          onClose={close}
          onRemoved={onRemoved}
        />
      )}
    </SettingsScreen>
  );
}
