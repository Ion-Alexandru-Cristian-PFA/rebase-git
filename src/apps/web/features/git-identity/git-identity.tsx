import { IconUser } from "@tabler/icons-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import {
  type GitIdentity,
  GitIdentityApi,
} from "#contracts/git-identity/git-identity.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { HiddenText } from "#web/components/ui/hidden-text.tsx";
import { Input } from "#web/components/ui/input.tsx";
import {
  SettingsField,
  SettingsRow,
} from "#web/components/ui/settings-layout.tsx";
import { useSetting } from "#web/features/settings/setting-rows.tsx";

export function ServerIdentityRow({
  icon,
  version,
}: {
  readonly icon: ReactNode;
  readonly version: string;
}) {
  const identity = useSetting(
    GitIdentityApi.read,
    undefined,
    GitIdentityApi.save,
  );
  const saved = identity.data;
  const missing =
    saved !== undefined &&
    (saved.name === undefined || saved.email === undefined);
  const [open, setOpen] = useState<boolean>();
  return (
    <SettingsRow
      {...(missing ? { badge: "Identity missing" } : {})}
      description={
        identity.error !== undefined ? (
          `Available · ${identity.error}`
        ) : saved === undefined || missing ? (
          `Available${missing ? " · Add your name and email to commit." : ""}`
        ) : (
          <>
            Available · Committing as <IdentityText identity={saved} />
          </>
        )
      }
      {...(saved === undefined
        ? {}
        : {
            details: {
              label: "Git identity",
              open: open ?? missing,
              onOpenChange: (next: boolean) => {
                identity.reset();
                setOpen(next);
              },
              content: (
                <IdentityForm
                  busy={identity.busy}
                  error={identity.saveError}
                  onSave={async (next) => {
                    const result = await identity.save(next);
                    if (result._tag === "Ok") setOpen(false);
                  }}
                  saved={saved}
                />
              ),
            },
          })}
      icon={icon}
      status={missing ? "attention" : "ready"}
      title="Git"
      value={version}
    />
  );
}

export function RepositoryIdentityRow({
  repositoryId,
}: {
  readonly repositoryId: string;
}) {
  const identity = useSetting(
    GitIdentityApi.readRepository,
    { repositoryId },
    GitIdentityApi.saveRepository,
  );
  const [open, setOpen] = useState<boolean>();
  const data = identity.data;
  const blank = [
    ...(data?.local.name === "" ? ["name"] : []),
    ...(data?.local.email === "" ? ["email"] : []),
  ];
  const overridden =
    data !== undefined &&
    (data.local.name !== undefined || data.local.email !== undefined);
  const effective: GitIdentity | undefined =
    data === undefined ? undefined : { ...data.inherited, ...data.local };
  return (
    <SettingsRow
      description={
        identity.error !== undefined ? (
          identity.error
        ) : effective === undefined ? undefined : blank.length > 0 ? (
          `This repository sets a blank ${blank.join(" and ")}.`
        ) : effective.name === undefined || effective.email === undefined ? (
          "Add your name and email to commit."
        ) : (
          <>
            <IdentityText identity={effective} />
            {overridden ? " · set for this repository" : null}
          </>
        )
      }
      {...(data === undefined
        ? {}
        : {
            details: {
              label: "Repository identity",
              open: open ?? blank.length > 0,
              onOpenChange: (next: boolean) => {
                identity.reset();
                setOpen(next);
              },
              content: (
                <IdentityForm
                  busy={identity.busy}
                  error={identity.saveError}
                  inherited={data.inherited}
                  onSave={async (next) => {
                    const result = await identity.save(next);
                    if (result._tag === "Ok") setOpen(false);
                  }}
                  saved={data.local}
                />
              ),
            },
          })}
      icon={
        <IconUser
          aria-hidden="true"
          className="size-4.5 text-muted-foreground"
        />
      }
      {...(blank.length > 0 ? { status: "attention" } : {})}
      title="Identity"
    />
  );
}

export function IdentityDialog({
  action,
  onDone,
  returnFocusTo,
}: {
  readonly action: string;
  readonly onDone: (saved: boolean) => void;
  readonly returnFocusTo: string;
}) {
  const identity = useSetting(
    GitIdentityApi.read,
    undefined,
    GitIdentityApi.save,
  );
  if (identity.data === undefined && identity.error === undefined) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && onDone(false)}>
      <DialogContent
        className="grid max-w-sm gap-4 p-4"
        finalFocus={() => document.getElementById(returnFocusTo)}
      >
        <DialogTitle className="text-heading font-medium">
          Add your name and email
        </DialogTitle>
        <IdentityForm
          action={action}
          busy={identity.busy}
          error={identity.saveError}
          onSave={async (next) => {
            const result = await identity.save(next);
            if (result._tag === "Ok") onDone(true);
          }}
          saved={identity.data ?? {}}
        />
      </DialogContent>
    </Dialog>
  );
}

function IdentityForm({
  action,
  saved,
  inherited,
  busy,
  error,
  onSave,
}: {
  readonly action?: string;
  readonly saved: GitIdentity;
  readonly inherited?: GitIdentity;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onSave: (identity: GitIdentity) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(saved.name ?? "");
  const [email, setEmail] = useState(saved.email ?? "");
  const next = identityOf(name, email);
  const ready =
    action === undefined
      ? next.name !== saved.name || next.email !== saved.email
      : next.name !== undefined && next.email !== undefined;
  const overridden =
    inherited !== undefined &&
    (saved.name !== undefined || saved.email !== undefined);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !busy) void onSave(next);
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <SettingsField id={`${id}-name`} label="Name">
        <Input
          autoComplete="name"
          id={`${id}-name`}
          maxLength={256}
          onChange={(event) => setName(event.target.value)}
          placeholder={inherited?.name ?? "Your name"}
          value={name}
        />
      </SettingsField>
      <SettingsField id={`${id}-email`} label="Email">
        <Input
          autoComplete="email"
          id={`${id}-email`}
          inputMode="email"
          maxLength={256}
          onChange={(event) => setEmail(event.target.value)}
          placeholder={inherited?.email ?? "you@example.com"}
          value={email}
        />
      </SettingsField>
      <div className="flex items-center justify-between gap-3">
        <p aria-live="polite" className="text-meta text-destructive">
          {error}
        </p>
        <div className="flex shrink-0 gap-2">
          {overridden ? (
            <Button
              disabled={busy}
              onClick={() => void onSave({})}
              size="xs"
              type="button"
              variant="outline"
            >
              Remove override
            </Button>
          ) : null}
          <Button disabled={!ready || busy} size="xs" type="submit">
            {action ?? "Save"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function IdentityText({ identity }: { readonly identity: GitIdentity }) {
  const value = [
    identity.name,
    identity.email === undefined ? undefined : `<${identity.email}>`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
  return (
    <HiddenText
      hideLabel={`Hide identity ${value}`}
      showLabel="Show identity"
      value={value}
    />
  );
}

function identityOf(name: string, email: string): GitIdentity {
  const trimmedName = name.trim();
  const trimmedEmail = email.trim();
  return {
    ...(trimmedName === "" ? {} : { name: trimmedName }),
    ...(trimmedEmail === "" ? {} : { email: trimmedEmail }),
  };
}
