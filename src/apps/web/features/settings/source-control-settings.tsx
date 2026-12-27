import {
  IconBrandAzure,
  IconBrandBitbucket,
  IconBrandGit,
  IconBrandGithub,
  IconBrandGitlab,
  IconDatabase,
  IconGitFork,
  IconRefresh,
  type TablerIcon,
} from "@tabler/icons-react";
import { Fragment, type ReactNode, useState } from "react";
import {
  type BitbucketToken,
  type GitHostKind,
  type GitHostStatus,
  type GitStatus,
  SourceControlApi,
  setupLinks,
} from "#contracts/source-control/source-control.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { HiddenText } from "#web/components/ui/hidden-text.tsx";
import {
  SettingsPage,
  SettingsRow,
  SettingsSection,
  WebLink,
} from "#web/components/ui/settings-layout.tsx";
import { Switch } from "#web/components/ui/switch.tsx";
import { ServerIdentityRow } from "#web/features/git-identity/git-identity.tsx";
import { GitInstallAction } from "#web/features/git-installation/git-installation.tsx";
import {
  type GitInstall,
  useGitInstall,
} from "#web/features/git-installation/use-git-install.ts";
import { ServerSigningRow } from "#web/features/git-signing/git-signing.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  fetchPruneSetting,
  pullStrategySetting,
} from "#web/features/remote-sync/sync-settings.ts";
import { CloneFolderRow } from "#web/features/repository-catalog/clone-folder-row.tsx";
import { BitbucketTokenForm } from "#web/features/settings/bitbucket-token-form.tsx";
import { ServerSettingRow } from "#web/features/settings/setting-rows.tsx";
import { ServerWorktreeLocationRow } from "#web/features/worktrees/worktree-location-row.tsx";
import {
  newBranchWorktreeSetting,
  switchToNewBranchSetting,
} from "#web/features/worktrees/worktree-settings.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

interface HostDescriptor {
  readonly label: string;
  readonly icon: TablerIcon;
  readonly color: string;
  readonly tool?: {
    readonly command: string;
    readonly minimum?: string;
    readonly url: string;
    readonly signIn: string;
  };
}

export const hostDescriptors: Record<GitHostKind, HostDescriptor> = {
  github: {
    label: "GitHub",
    icon: IconBrandGithub,
    color: "text-foreground/80",
    tool: {
      command: "gh",
      url: setupLinks.gh,
      signIn: "gh auth login",
    },
  },
  gitlab: {
    label: "GitLab",
    icon: IconBrandGitlab,
    color: "text-[#fc6d26]",
    tool: {
      command: "glab",
      url: setupLinks.glab,
      signIn: "glab auth login",
    },
  },
  "azure-devops": {
    label: "Azure DevOps",
    icon: IconBrandAzure,
    color: "text-[#3b8eea]",
    tool: {
      command: "az",
      url: setupLinks.az,
      signIn: "az login --allow-no-subscriptions",
    },
  },
  bitbucket: {
    label: "Bitbucket",
    icon: IconBrandBitbucket,
    color: "text-[#2684ff]",
  },
  forgejo: {
    label: "Forgejo / Gitea",
    icon: IconGitFork,
    color: "text-[#ff6600]",
    tool: {
      command: "tea",
      minimum: "0.12 or newer",
      url: setupLinks.tea,
      signIn: "tea login add",
    },
  },
};

export function SourceControlSettings() {
  const discovery = useEnvironmentQuery(SourceControlApi.discover, undefined, {
    changes: "none",
    refetchOnWindowFocus: "always",
  });
  const install = useGitInstall();
  const rescan = (
    <Button
      aria-label="Rescan"
      disabled={discovery.isFetching || install.rereading}
      onClick={() => {
        void discovery.refetch();
        void install.reread();
      }}
      size="icon-xs"
      variant="ghost"
    >
      <IconRefresh aria-hidden="true" className="size-4" />
    </Button>
  );

  return (
    <SettingsPage title="Source control">
      <SettingsSection action={rescan} title="Tools">
        <GitRow install={install} />
        {discovery.data === undefined ? (
          <Checking failed={discovery.isError} />
        ) : (
          <LfsRow lfs={discovery.data.lfs} />
        )}
        <ServerSigningRow />
      </SettingsSection>
      <SettingsSection>
        <ServerSettingRow setting={pullStrategySetting} />
        <ServerSettingRow setting={fetchPruneSetting} />
        <CloneFolderRow />
      </SettingsSection>
      <SettingsSection title="Branches">
        <ServerSettingRow setting={newBranchWorktreeSetting} />
        <ServerSettingRow setting={switchToNewBranchSetting} />
        <ServerWorktreeLocationRow />
      </SettingsSection>
      <SettingsSection title="Hosts">
        {discovery.data === undefined ? (
          <Checking failed={discovery.isError} />
        ) : (
          discovery.data.hosts.map((host) => (
            <HostRow host={host} key={host.kind} />
          ))
        )}
      </SettingsSection>
    </SettingsPage>
  );
}

function versionNumber(version: string) {
  return /\d+(?:\.\d+)+/.exec(version)?.[0] ?? version;
}

const gitIcon = <IconBrandGit aria-hidden="true" className="size-4.5" />;

function GitRow({ install }: { readonly install: GitInstall }) {
  const { git, offer, progress, finished } = install;
  if (git === undefined) return null;
  const idle = progress === null && !finished;
  const action = <GitInstallAction install={install} />;
  return git._tag === "Missing" ? (
    <SettingsRow
      {...(idle && { badge: "Not installed" })}
      description={
        idle && offer === undefined ? (
          <>
            Get it from <WebLink url={setupLinks.git} />
          </>
        ) : undefined
      }
      icon={gitIcon}
      title="Git"
    >
      {action}
    </SettingsRow>
  ) : (
    <ServerIdentityRow
      badge={idle ? updateBadge(install) : undefined}
      icon={gitIcon}
      version={git.version}
    >
      {action}
    </ServerIdentityRow>
  );
}

function updateBadge({ git, offer }: GitInstall) {
  if (git?._tag === "Outdated") return "Too old";
  if (offer === undefined) return undefined;
  return offer.version ? `${offer.version} available` : "Update available";
}

function LfsRow({ lfs }: { readonly lfs: GitStatus }) {
  return lfs._tag === "Available" ? (
    <SettingsRow
      icon={<IconDatabase aria-hidden="true" className="size-4.5" />}
      title="Git LFS"
      value={versionNumber(lfs.version)}
    />
  ) : (
    <SettingsRow
      description={
        <>
          Not installed · <WebLink url={setupLinks.lfs} />
        </>
      }
      icon={
        <IconDatabase
          aria-hidden="true"
          className="size-4.5 text-muted-foreground"
        />
      }
      title="Git LFS"
    />
  );
}

function HostRow({ host }: { readonly host: GitHostStatus }) {
  const descriptor = hostDescriptors[host.kind];
  const errorToast = useErrorToast();
  const setEnabled = useCommand(SourceControlApi.setHostEnabled);
  const signedIn =
    host._tag === "SignedIn" || (host._tag === "Token" && host.saved !== null);
  const icon = (
    <descriptor.icon
      aria-hidden="true"
      className={`size-4.5 ${signedIn ? descriptor.color : "text-muted-foreground"}`}
    />
  );
  const enabled = setEnabled.running
    ? (setEnabled.input?.enabled ?? host.enabled)
    : host.enabled;
  const toggle = signedIn ? (
    <Switch
      aria-label={`Use ${descriptor.label}`}
      checked={enabled}
      disabled={setEnabled.running}
      onCheckedChange={async (checked) =>
        errorToast.failure(
          "saveSourceControl",
          await setEnabled.run({ kind: host.kind, enabled: checked }),
        )
      }
    />
  ) : undefined;
  if (host._tag === "Token")
    return (
      <TokenRow
        icon={icon}
        label={descriptor.label}
        saved={host.saved}
        toggle={toggle}
      />
    );
  return (
    <SettingsRow
      description={
        host._tag === "SignedIn" ? (
          host.accounts.map(({ host: server, account }, index) => (
            <Fragment key={`${account}@${server}`}>
              {index === 0 ? null : ", "}
              <HiddenText
                hideLabel={`Hide account ${account} on ${server}`}
                showLabel={`Show account on ${server}`}
                value={account}
              />{" "}
              on {server}
            </Fragment>
          ))
        ) : descriptor.tool === undefined ? undefined : host._tag ===
          "SignedOut" ? (
          <>
            Not signed in · <Code>{descriptor.tool.signIn}</Code>
          </>
        ) : (
          <>
            Needs <Code>{descriptor.tool.command}</Code>{" "}
            {descriptor.tool.minimum === undefined
              ? null
              : `${descriptor.tool.minimum} `}
            · <WebLink url={descriptor.tool.url} />
          </>
        )
      }
      icon={icon}
      {...(host._tag === "Missing"
        ? {}
        : { status: signedIn ? "ready" : "attention" })}
      title={descriptor.label}
    >
      {toggle}
    </SettingsRow>
  );
}

function TokenRow({
  icon,
  label,
  saved,
  toggle,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly saved: BitbucketToken | null;
  readonly toggle: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const missingScopes =
    saved?._tag === "ApiToken" && saved.missingScopes.length > 0;
  return (
    <SettingsRow
      {...(missingScopes ? { badge: "Missing scopes" } : {})}
      description={
        saved === null ? (
          "Not signed in"
        ) : saved._tag === "AccessToken" ? (
          "Access token"
        ) : (
          <HiddenText
            hideLabel={`Hide account ${saved.account} on bitbucket.org`}
            showLabel="Show account on bitbucket.org"
            value={saved.account}
          />
        )
      }
      details={{
        label: `${label} token`,
        open,
        onOpenChange: setOpen,
        content: (
          <BitbucketTokenForm onSaved={() => setOpen(false)} saved={saved} />
        ),
      }}
      icon={icon}
      {...(saved === null
        ? {}
        : { status: missingScopes ? "attention" : "ready" })}
      title={label}
    >
      {toggle}
    </SettingsRow>
  );
}

function Checking({ failed }: { readonly failed: boolean }) {
  return (
    <p className="px-3 py-3 text-meta text-muted-foreground sm:px-4">
      {failed
        ? "Couldn't look for Git and its tools."
        : "Looking for Git and its tools…"}
    </p>
  );
}

function Code({ children }: { readonly children: ReactNode }) {
  return (
    <code className="rounded-control bg-muted px-1 py-px text-badge">
      {children}
    </code>
  );
}
