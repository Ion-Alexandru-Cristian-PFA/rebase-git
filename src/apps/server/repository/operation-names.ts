import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { inspect } from "#server/repository/operation-inspection.ts";

export async function readSubject(
  git: GitCommandRunner,
  worktreePath: string,
  commit: string,
) {
  const subject = await inspect(
    git,
    worktreePath,
    ["log", "--max-count=1", "--no-show-signature", "--format=%s", commit],
    { exitCodes: [0, 128] },
  );
  return subject.trim() || null;
}

export async function readOnto(
  git: GitCommandRunner,
  worktreePath: string,
  rebase: {
    readonly branch: string | null;
    readonly onto: string | null;
    readonly original: string | null;
  },
) {
  const commit = rebase.onto?.trim();
  const original = rebase.original?.trim();
  if (!commit || !original) return null;
  const [added, name] = await Promise.all([
    inspect(
      git,
      worktreePath,
      ["rev-list", "--max-count=1", commit, `^${original}`],
      { exitCodes: [0, 128] },
    ),
    readBranchAt(git, worktreePath, commit, rebase.branch),
  ]);
  return added.trim() === ""
    ? null
    : { name: name ?? commit.slice(0, 8), commit };
}

export async function readBranchAt(
  git: GitCommandRunner,
  worktreePath: string,
  commit: string,
  target: string | null,
) {
  const [upstream, found] = await Promise.all([
    target === null
      ? ""
      : inspect(git, worktreePath, [
          "for-each-ref",
          "--format=%(upstream:short)",
          `refs/heads/${target}`,
        ]),
    inspect(
      git,
      worktreePath,
      [
        "for-each-ref",
        `--points-at=${commit}`,
        "--format=%(refname:short)%00%(symref:short)",
        "refs/heads",
        "refs/remotes",
      ],
      { exitCodes: [0, 128, 129] },
    ),
  ]);
  const refs = found
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\0"));
  const names = refs.flatMap(([name, symref]) =>
    symref || name === target ? [] : [name],
  );
  const preferred = [upstream.trim(), ...refs.map(([, symref]) => symref)].find(
    (name) => name && names.includes(name),
  );
  return preferred ?? names[0] ?? null;
}
