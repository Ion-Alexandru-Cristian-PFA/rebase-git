import { IconKey } from "@tabler/icons-react";
import type { ReactNode } from "react";
import {
  GitSigningApi,
  type Signing,
  type SigningChoice,
  type SigningFormat,
  sameSigningKey,
} from "#contracts/git-signing/git-signing.contract.ts";
import { SettingsRow } from "#web/components/ui/settings-layout.tsx";
import { SettingsSelect } from "#web/components/ui/settings-select.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useSetting } from "#web/features/settings/setting-rows.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";

const title = "Sign commits";
const formatNames: Readonly<Record<SigningFormat, string>> = {
  openpgp: "GPG",
  ssh: "SSH",
  x509: "X.509",
};

type SigningOption = {
  readonly label: string;
  readonly value: string;
  readonly choice: SigningChoice | null;
};

const keyIcon = (
  <IconKey aria-hidden="true" className="size-4.5 text-muted-foreground" />
);

export function ServerSigningRow() {
  const signing = useSetting(GitSigningApi.read, undefined, GitSigningApi.save);
  const errorToast = useErrorToast();
  const data = signing.data;
  if (data === undefined)
    return (
      <SettingsRow description={signing.error} icon={keyIcon} title={title} />
    );
  return (
    <SigningRow
      icon={keyIcon}
      configured={data}
      disabled={signing.busy}
      error={signing.error}
      onChoose={async (choice) => {
        if (choice !== null)
          errorToast.failure("saveSigning", await signing.save(choice));
      }}
      value={signing.pending === undefined ? data : signing.pending.value}
    />
  );
}

export function RepositorySigningRow({
  repositoryId,
}: {
  readonly repositoryId: string;
}) {
  const signing = useSetting(
    GitSigningApi.readRepository,
    { repositoryId },
    GitSigningApi.saveRepository,
  );
  const errorToast = useErrorToast();
  const data = signing.data;
  if (data === undefined)
    return <SettingsRow description={signing.error} title={title} />;
  return (
    <SigningRow
      configured={data.local ?? data.inherited}
      disabled={signing.busy}
      error={signing.error}
      inherited={data.inherited}
      onChoose={async (choice) =>
        errorToast.failure("saveSigning", await signing.save(choice))
      }
      value={signing.pending === undefined ? data.local : signing.pending.value}
    />
  );
}

function SigningRow({
  icon,
  configured,
  error,
  inherited,
  value,
  disabled,
  onChoose,
}: {
  readonly icon?: ReactNode;
  readonly configured: Signing;
  readonly error: string | undefined;
  readonly inherited?: Signing;
  readonly value: SigningChoice | null;
  readonly disabled: boolean;
  readonly onChoose: (choice: SigningChoice | null) => void;
}) {
  const keys = useEnvironmentQuery(GitSigningApi.keys, undefined, {
    changes: "none",
    refetchOnWindowFocus: "always",
  });
  if (
    keys.data?.length === 0 &&
    configured._tag === "Off" &&
    inherited?._tag !== "Key"
  )
    return (
      <SettingsRow
        description={error ?? "No signing keys"}
        title={title}
        icon={icon}
      />
    );
  const listed = keys.data ?? [];
  const known =
    configured._tag === "Key" &&
    !listed.some((key) => sameSigningKey(key, configured))
      ? [configured, ...listed]
      : listed;
  const options: readonly SigningOption[] = [
    ...(inherited === undefined
      ? []
      : [
          {
            label: `Default (${describe(inherited)})`,
            value: "default",
            choice: null,
          },
        ]),
    { label: "Off", value: "off", choice: { _tag: "Off" } },
    ...known.map((key) => ({
      label: describe({ _tag: "Key", ...key }),
      value: `${key.format}:${key.key}`,
      choice: { _tag: "Key" as const, format: key.format, key: key.key },
    })),
  ];
  return (
    <SettingsRow
      description={
        error ??
        (keys.data === undefined && keys.isError
          ? "Couldn't look for signing keys."
          : undefined)
      }
      title={title}
      icon={icon}
    >
      <SettingsSelect
        disabled={disabled}
        label={title}
        onValueChange={(next) => {
          const option = options.find((candidate) => candidate.value === next);
          if (option !== undefined) onChoose(option.choice);
        }}
        options={options}
        value={selected(options, value)}
      />
    </SettingsRow>
  );
}

function selected(
  options: readonly SigningOption[],
  value: SigningChoice | null,
) {
  if (value === null) return "default";
  if (value._tag === "Off") return "off";
  return (
    options.find(
      ({ choice }) => choice?._tag === "Key" && sameSigningKey(choice, value),
    )?.value ?? "off"
  );
}

function describe(signing: Signing) {
  return signing._tag === "Off"
    ? "Off"
    : `${formatNames[signing.format]} · ${signing.label}`;
}
