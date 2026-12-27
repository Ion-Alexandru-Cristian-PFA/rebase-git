import { IconArrowRight } from "@tabler/icons-react";
import { type FormEvent, useId, useState } from "react";
import type {
  GitInstallerDescription,
  GitInstallRejected,
} from "#contracts/git-installation/git-installation.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { SettingsField } from "#web/components/ui/settings-layout.tsx";
import type {
  GitInstall,
  GitOffer,
} from "#web/features/git-installation/use-git-install.ts";

export const sourceNotes: Record<
  NonNullable<GitInstallerDescription["source"]>,
  string
> = {
  CommandLineTools: "Apple's Command Line Tools include Git.",
  GitCorePpa: "Adds the Git maintainers' package source for Ubuntu 22.04.",
};

const refusals: Partial<Record<GitInstallRejected["reason"], string>> = {
  WrongPassword: "Incorrect password. Try again.",
  NotAllowed:
    "This account can't install software here. Ask an administrator to install Git.",
};

export function GitInstallDialog({
  install,
}: {
  readonly install: GitInstall;
}) {
  const { offer } = install;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !install.running) install.cancel();
      }}
      open={install.asking && offer !== undefined}
    >
      <DialogContent className="max-w-sm p-4">
        {offer === undefined ? null : (
          <GitInstallForm install={install} offer={offer} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function GitInstallForm({
  install,
  offer,
}: {
  readonly install: GitInstall;
  readonly offer: GitOffer;
}) {
  const id = useId();
  const [password, setPassword] = useState("");
  const { passwordFor, source } = offer.installer;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (install.running) return;
    setPassword("");
    void install.run(passwordFor === null ? null : password);
  };
  const refusal = install.refused && refusals[install.refused];
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <DialogTitle className="text-heading font-medium">
        {offer.action}
      </DialogTitle>
      {offer.current === undefined || !offer.version ? null : (
        <dl className="flex items-center justify-between gap-4 text-body">
          <dt className="font-medium">Git</dt>
          <dd className="flex items-center gap-1.5 font-mono text-meta">
            <span className="text-muted-foreground">{offer.current}</span>
            <IconArrowRight
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
            <span className="sr-only">to</span>
            {offer.version}
          </dd>
        </dl>
      )}
      {source === null ? null : (
        <p className="text-body text-muted-foreground">{sourceNotes[source]}</p>
      )}
      {passwordFor === null ? (
        refusal === undefined ? null : (
          <p className="text-meta text-destructive" role="alert">
            {refusal}
          </p>
        )
      ) : (
        <SettingsField
          error={refusal}
          id={id}
          label={`Password for ${passwordFor.user} on ${passwordFor.machine}`}
        >
          <Input
            aria-invalid={refusal !== undefined}
            autoComplete="off"
            autoFocus
            id={id}
            maxLength={1_024}
            onChange={(event) => setPassword(event.target.value)}
            readOnly={install.running}
            type="password"
            value={password}
          />
        </SettingsField>
      )}
      <div className="flex justify-end gap-2">
        <Button
          disabled={install.running}
          onClick={install.cancel}
          size="sm"
          type="button"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          disabled={
            install.running || (passwordFor !== null && password === "")
          }
          size="sm"
          type="submit"
        >
          {install.running ? "Checking…" : offer.action}
        </Button>
      </div>
    </form>
  );
}
