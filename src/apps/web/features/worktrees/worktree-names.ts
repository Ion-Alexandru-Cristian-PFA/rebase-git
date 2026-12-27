import type { RepositoryWorktree } from "#contracts/repository-refs/repository-refs.contract.ts";

export function worktreeName(path: string) {
  return folderNames(path).at(-1) ?? path;
}

export function worktreeNames(
  worktrees: readonly Pick<RepositoryWorktree, "path">[],
): ReadonlyMap<string, string> {
  const folders = worktrees.map(({ path }) => folderNames(path));
  const ending = (of: readonly string[], length: number) =>
    of.slice(-length).join("/");
  const unique = (names: readonly string[], index: number) => {
    let length = 1;
    while (
      length < names.length &&
      folders.some(
        (other, at) =>
          at !== index && ending(other, length) === ending(names, length),
      )
    )
      length++;
    return ending(names, length);
  };
  return new Map(
    worktrees.map(({ path }, index) => [
      path,
      unique(folders[index] ?? [], index),
    ]),
  );
}

function folderNames(path: string) {
  return path.split(/[\\/]/).filter((part) => part.length > 0);
}
