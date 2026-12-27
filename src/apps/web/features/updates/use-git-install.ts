import { useState } from "react";
import {
  type GitInstallation,
  GitInstallationApi,
  type GitInstallerDescription,
  type GitInstallRejected,
} from "#contracts/git-installation/git-installation.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { rejection } from "#web/platform/query/request-failure.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

const rereadAfter = 60 * 60_000;

export type GitInstall = ReturnType<typeof useGitInstall>;

export interface GitOffer {
  readonly action: "Install Git" | "Update Git";
  readonly current?: string;
  readonly version?: string | null;
  readonly installer: GitInstallerDescription;
}

export function useGitInstall() {
  const query = useEnvironmentQuery(GitInstallationApi.read, undefined, {
    changes: "git-installation",
    refetchOnWindowFocus: true,
    staleTime: (data) => (data?.git._tag === "Ready" ? rereadAfter : 0),
  });
  const installation = query.data;
  const errorToast = useErrorToast();
  const command = useCommand(GitInstallationApi.install, {
    gcTime: 0,
    answers: (value) => [answer(GitInstallationApi.read, undefined, value)],
  });
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<GitInstallRejected["reason"]>();
  const [finished, setFinished] = useState(false);
  const offer = installation && offerFor(installation);
  const progress = installation?.progress ?? null;
  if (asking && progress !== null) setAsking(false);

  const run = async (password: string | null, afterInstall?: () => void) => {
    setRefused(undefined);
    const result = await command.run({ password });
    command.reset();
    if (result._tag === "Ok") {
      setAsking(false);
      if (afterInstall === undefined) setFinished(true);
      else afterInstall();
      return;
    }
    const reason = rejection(result)?.reason;
    if (reason === "PasswordNeeded") await query.refetch();
    setRefused(reason);
    setAsking(reason !== undefined && reason !== "Failed");
    if (reason === undefined || reason === "Failed")
      errorToast.failure(
        offer?.action === "Update Git" ? "updateGit" : "installGit",
        result,
      );
  };

  return {
    git: installation?.git,
    reread: query.refetch,
    rereading: query.isFetching,
    offer,
    progress,
    finished,
    finish: () => setFinished(false),
    begin: () => {
      setRefused(undefined);
      if (offer?.version === undefined && offer?.installer.passwordFor === null)
        void run(null);
      else setAsking(true);
    },
    asking,
    cancel: () => setAsking(false),
    run,
    running: command.running,
    canRun: command.canRun && !command.running,
    refused,
  };
}

function offerFor({ git, update }: GitInstallation): GitOffer | undefined {
  switch (git._tag) {
    case "Ready":
      return update === null
        ? undefined
        : { action: "Update Git", current: git.version, ...update };
    case "Outdated":
      return git.installer === null
        ? undefined
        : {
            action: "Update Git",
            current: git.version,
            installer: git.installer,
          };
    case "Missing":
      return git.installer === null
        ? undefined
        : { action: "Install Git", installer: git.installer };
  }
}
