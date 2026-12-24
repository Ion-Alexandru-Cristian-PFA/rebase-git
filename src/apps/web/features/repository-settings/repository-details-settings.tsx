import { useState } from "react";
import { Button } from "#web/components/ui/button.tsx";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import {
  type ErrorAction,
  useErrorToast,
} from "#web/features/notifications/notifications.tsx";
import { RemoveRepositoryButton } from "#web/features/repository-catalog/remove-repository.tsx";

export function RepositoryDetailsSettings({
  path,
  connected,
  repositoryId,
  copyPath,
  reveal,
  onRemoved,
}: {
  readonly path: string;
  readonly connected: boolean;
  readonly repositoryId: string;
  readonly copyPath: () => Promise<void>;
  readonly reveal: (() => Promise<void>) | undefined;
  readonly onRemoved: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const errorToast = useErrorToast();
  const run = async (
    action: () => Promise<void>,
    failure: ErrorAction,
    success?: string,
  ) => {
    setPending(true);
    setMessage(undefined);
    try {
      await action();
      setMessage(success);
    } catch {
      errorToast.show(failure);
    }
    setPending(false);
  };
  return (
    <>
      <SettingsRow
        title="Checkout path"
        description={<span className="break-all font-mono">{path}</span>}
      >
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => void run(copyPath, "copyPath", "Path copied.")}
        >
          Copy path
        </Button>
        {reveal === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={pending || !connected}
            onClick={() => void run(reveal, "revealRepository")}
          >
            Reveal
          </Button>
        )}
      </SettingsRow>
      <SettingsRow
        title="Remove from Rebase"
        description={
          connected
            ? "The repository and its files stay on disk."
            : "Connect with repository catalog access to remove this repository."
        }
      >
        <RemoveRepositoryButton
          onRemoved={onRemoved}
          repositoryId={repositoryId}
        >
          Remove repository
        </RemoveRepositoryButton>
      </SettingsRow>
      {message === undefined ? null : (
        <p
          role="status"
          className="px-3 py-3 text-meta text-muted-foreground sm:px-4"
        >
          {message}
        </p>
      )}
    </>
  );
}
