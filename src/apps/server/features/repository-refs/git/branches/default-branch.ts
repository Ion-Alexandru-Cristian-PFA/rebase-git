import {
  type GitCommandRunner,
  runRepositoryGit,
} from "#server/adapters/local-git/git-commands.ts";
import { parseForEachRef } from "#server/features/repository-refs/git/parse-for-each-ref.ts";
import { refCommand } from "#server/features/repository-refs/git/ref-git.ts";

export const remoteHeads = "refs/remotes/**/HEAD";

export function defaultBranchIn(
  refs: readonly { readonly ref: string; readonly symref: string }[],
) {
  const remotes = refs.flatMap(({ ref, symref }) => {
    const remote = ref.slice(0, -"HEAD".length);
    return ref.startsWith("refs/remotes/") && symref.startsWith(remote)
      ? [{ remote, name: symref.slice(remote.length) }]
      : [];
  });
  const local = (name: string) =>
    refs.some(({ ref }) => ref === `refs/heads/${name}`) ? name : undefined;
  return (
    remotes.find(({ remote }) => remote === "refs/remotes/origin/")?.name ??
    remotes[0]?.name ??
    local("main") ??
    local("master")
  );
}

export async function readDefaultBranch(
  git: GitCommandRunner,
  directory: string,
) {
  const output = await runRepositoryGit(
    git,
    directory,
    [
      "for-each-ref",
      "--format=%(refname)%00%(symref)",
      "refs/heads/main",
      "refs/heads/master",
      remoteHeads,
    ],
    refCommand,
  );
  return defaultBranchIn(
    parseForEachRef(output).map(([ref = "", symref = ""]) => ({ ref, symref })),
  );
}
