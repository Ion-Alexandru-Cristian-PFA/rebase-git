import { IconUser } from "@tabler/icons-react";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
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
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  useSetting,
  useSettingDraft,
} from "#web/features/settings/setting-rows.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import type {
  RequestFailure,
  TaggedFailure,
} from "#web/platform/query/request-failure.ts";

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
  const wrongEmail = emailProblem(saved?.email ?? "") !== undefined;
  const [open, setOpen] = useState<boolean>();
  return (
    <SettingsRow
      {...(missing
        ? { badge: "Identity missing" }
        : wrongEmail
          ? { badge: "Check the email" }
          : {})}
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
              onOpenChange: setOpen,
              content: (
                <IdentityFields
                  onSave={(next) => {
                    setOpen(true);
                    return identity.save(next);
                  }}
                  saved={saved}
                />
              ),
            },
          })}
      icon={icon}
      status={missing || wrongEmail ? "attention" : "ready"}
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
  const wrongEmail = emailProblem(effective?.email ?? "") !== undefined;
  return (
    <SettingsRow
      description={
        identity.error !== undefined ? (
          identity.error
        ) : effective === undefined ? undefined : blank.length > 0 ? (
          `This project sets a blank ${blank.join(" and ")}.`
        ) : effective.name === undefined || effective.email === undefined ? (
          "Add your name and email to commit."
        ) : (
          <>
            <IdentityText identity={effective} />
            {overridden ? " · set for this project" : null}
          </>
        )
      }
      {...(data === undefined
        ? {}
        : {
            details: {
              label: "Project identity",
              open: open ?? blank.length > 0,
              onOpenChange: setOpen,
              content: (
                <IdentityFields
                  inherited={data.inherited}
                  onSave={(next) => {
                    setOpen(true);
                    return identity.save(next);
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
      {...(wrongEmail ? { badge: "Check the email" } : {})}
      {...(blank.length > 0 || wrongEmail ? { status: "attention" } : {})}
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

function IdentityFields({
  saved,
  inherited,
  onSave,
}: {
  readonly saved: GitIdentity;
  readonly inherited?: GitIdentity;
  readonly onSave: (
    identity: GitIdentity,
  ) => Promise<{ readonly _tag: "Ok" } | RequestFailure<TaggedFailure>>;
}) {
  const id = useId();
  const { connected } = useEnvironment();
  const errorToast = useErrorToast();
  const requested = useRef<GitIdentity>(undefined);
  const save = async (next: GitIdentity) => {
    requested.current = next;
    const result = await onSave(next);
    if (requested.current === next) requested.current = undefined;
    errorToast.failure("saveIdentity", result);
    return result;
  };
  const latest = () => requested.current ?? saved;
  const name = useSettingDraft({
    value: saved.name ?? "",
    save: (text) => save(identityOf(text, latest().email ?? "")),
  });
  const email = useSettingDraft({
    value: saved.email ?? "",
    problem: emailProblem,
    save: (text) => save(identityOf(latest().name ?? "", text)),
  });
  const overridden =
    inherited !== undefined &&
    (saved.name !== undefined || saved.email !== undefined);
  return (
    <div className="grid gap-4">
      <SettingsField id={`${id}-name`} label="Name">
        <Input
          {...name.inputProps}
          autoComplete="name"
          disabled={!connected}
          id={`${id}-name`}
          maxLength={256}
          placeholder={inherited?.name ?? "Your name"}
        />
      </SettingsField>
      <SettingsField error={email.error} id={`${id}-email`} label="Email">
        <Input
          {...email.inputProps}
          autoComplete="email"
          disabled={!connected}
          id={`${id}-email`}
          inputMode="email"
          maxLength={256}
          placeholder={inherited?.email ?? "you@example.com"}
        />
      </SettingsField>
      {overridden ? (
        <Button
          className="justify-self-end"
          disabled={!connected}
          onClick={() => {
            name.reset();
            email.reset();
            void save({});
          }}
          size="xs"
          variant="outline"
        >
          Remove override
        </Button>
      ) : null}
    </div>
  );
}

function IdentityForm({
  action,
  saved,
  busy,
  error,
  onSave,
}: {
  readonly action: string;
  readonly saved: GitIdentity;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly onSave: (identity: GitIdentity) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(saved.name ?? "");
  const [email, setEmail] = useState(saved.email ?? "");
  const [invalid, setInvalid] = useState<string>();
  const next = identityOf(name, email);
  const ready = next.name !== undefined && next.email !== undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    const problem = emailProblem(email.trim());
    setInvalid(problem);
    if (problem === undefined) void onSave(next);
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <SettingsField id={`${id}-name`} label="Name">
        <Input
          autoComplete="name"
          id={`${id}-name`}
          maxLength={256}
          onChange={(event) => setName(event.target.value)}
          placeholder="Your name"
          value={name}
        />
      </SettingsField>
      <SettingsField error={invalid} id={`${id}-email`} label="Email">
        <Input
          aria-invalid={invalid !== undefined}
          autoComplete="email"
          id={`${id}-email`}
          inputMode="email"
          maxLength={256}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          value={email}
        />
      </SettingsField>
      <div className="flex items-center justify-between gap-3">
        <p aria-live="polite" className="text-meta text-destructive">
          {error}
        </p>
        <Button disabled={!ready || busy} size="xs" type="submit">
          {action}
        </Button>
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
  if (emailProblem(identity.email ?? "") !== undefined)
    return <span className="text-foreground/90 wrap-anywhere">{value}</span>;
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

function emailProblem(email: string) {
  return email === "" || /^\S+@\S+$/.test(email)
    ? undefined
    : "Enter an email address, like you@example.com.";
}
