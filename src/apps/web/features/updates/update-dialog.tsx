import { IconAlertTriangle, IconArrowRight } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import type {
  GitInstallerDescription,
  GitInstallRejected,
} from "#contracts/git-installation/git-installation.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { Input } from "#web/components/ui/input.tsx";
import { SettingsField } from "#web/components/ui/settings-layout.tsx";
import type {
  GitInstall,
  GitOffer,
} from "#web/features/updates/use-git-install.ts";
import type { RebaseUpdate } from "#web/features/updates/use-rebase-update.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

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

export function updateTitle(
  git: GitOffer | undefined,
  rebase: RebaseUpdate | undefined,
) {
  if (rebase === undefined) return git?.action;
  return git === undefined ? "Update Rebase" : "Update Git and Rebase";
}

export function canUpdate(
  git: GitInstall | undefined,
  rebase: RebaseUpdate | undefined,
) {
  return (git?.offer === undefined || git.canRun) && rebase?.canRun !== false;
}

export function UpdateDialog({
  git,
  rebase,
}: {
  readonly git?: GitInstall;
  readonly rebase?: RebaseUpdate | undefined;
}) {
  const open =
    (git?.asking === true && git.offer !== undefined) ||
    rebase?.asking === true;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open || git?.running) return;
        git?.cancel();
        rebase?.cancel();
      }}
      open={open}
    >
      <DialogContent className="max-w-sm p-4">
        {open ? <UpdateForm git={git} rebase={rebase} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function UpdateForm({
  git,
  rebase,
}: {
  readonly git: GitInstall | undefined;
  readonly rebase: RebaseUpdate | undefined;
}) {
  const id = useId();
  const [password, setPassword] = useState("");
  const offer = git?.offer;
  const passwordFor = offer?.installer.passwordFor ?? null;
  const source = offer?.installer.source ?? null;
  const checking = git?.running === true;
  const terminals = useEnvironmentQuery(
    TerminalsApi.busy,
    rebase?.stopsTerminals ? undefined : skipToken,
    { changes: "none", gcTime: 0, staleTime: 0 },
  );
  const canRun = canUpdate(git, rebase) && !terminals.isFetching;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canRun) return;
    setPassword("");
    if (git === undefined || offer === undefined) void rebase?.start();
    else {
      rebase?.cancel();
      void git.run(
        passwordFor === null ? null : password,
        rebase && (() => void rebase.start()),
      );
    }
  };
  const refusal = git?.refused && refusals[git.refused];
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <DialogTitle className="text-heading font-medium">
        {updateTitle(offer, rebase)}
      </DialogTitle>
      <dl className="grid gap-2 empty:hidden">
        {offer?.current === undefined || !offer.version ? null : (
          <VersionChange from={offer.current} name="Git" to={offer.version} />
        )}
        {rebase?.version === undefined ? null : (
          <VersionChange
            from={shortVersion(rebase.current)}
            name="Rebase"
            to={shortVersion(rebase.version)}
          />
        )}
      </dl>
      {source === null ? null : (
        <p className="text-body text-muted-foreground">{sourceNotes[source]}</p>
      )}
      {terminals.data === true ? (
        <p className="flex items-center gap-2 text-body text-warning">
          <IconAlertTriangle aria-hidden="true" className="size-4.5 shrink-0" />
          Restarting will stop the running terminal job.
        </p>
      ) : null}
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
            readOnly={checking}
            type="password"
            value={password}
          />
        </SettingsField>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose
          disabled={checking}
          render={<Button size="sm" variant="ghost" />}
        >
          Cancel
        </DialogClose>
        <Button
          disabled={!canRun || (passwordFor !== null && password === "")}
          size="sm"
          type="submit"
        >
          {checking
            ? "Checking…"
            : rebase === undefined
              ? offer?.action
              : "Update and restart"}
        </Button>
      </div>
    </form>
  );
}

function VersionChange({
  name,
  from,
  to,
}: {
  readonly name: string;
  readonly from: string;
  readonly to: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 text-body">
      <dt className="font-medium">{name}</dt>
      <dd className="flex items-center gap-1.5 font-mono text-meta">
        <span className="text-muted-foreground">{from}</span>
        <IconArrowRight
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
        <span className="sr-only">to</span>
        {to}
      </dd>
    </div>
  );
}

function shortVersion(version: string) {
  const nightly = /-nightly\.\d+\.(\d+)$/.exec(version)?.[1];
  return nightly === undefined ? version : `Nightly ${nightly}`;
}

export function RebaseUpdateAction({
  update,
}: {
  readonly update: RebaseUpdate;
}) {
  return (
    <>
      <Button
        aria-haspopup="dialog"
        disabled={!update.canRun}
        onClick={update.ask}
        size="sm"
      >
        Update and restart…
      </Button>
      <UpdateDialog rebase={update} />
    </>
  );
}
