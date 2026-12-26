import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { RouteInput } from "#contracts/environment-connection/environment-route.contract.ts";
import {
  type ChangeSelection,
  type ChangesMutated,
  type ChangesScope,
  type IgnorePaths,
  type MutateChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommand } from "#server/adapters/local-git/git-commands.ts";
import { createRepository, expectedCheckout } from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

const exec = promisify(execFile);

export async function changesFixture(
  initial = true,
  afterCommand?: (command: GitCommand) => Promise<void>,
) {
  const environment = await openTestEnvironment({
    git: (runner) => ({
      ...runner,
      run: async (command) => {
        const output = await runner.run(command);
        await afterCommand?.(command);
        return output;
      },
    }),
  });
  const directory = join(environment.home, "repository");
  const git = (...args: string[]) => exec("git", ["-C", directory, ...args]);
  await createRepository(directory, { commits: [] });
  await writeFile(join(directory, "file.txt"), "one\ntwo\nthree\n");
  if (initial) {
    await git("add", ".");
    await git("commit", "-m", "Initial");
  }
  const repositoryId = (await environment.remember(directory)).id;
  const scope: ChangesScope = {
    repositoryId,
    worktreePath: directory,
    amend: false,
  };
  const service = environment.routes(RepositoryChangesApi);
  const read = (amend = false) => service.read({ ...scope, amend });
  const diff = (
    section: "staged" | "unstaged" = "unstaged",
    amend = false,
    path = "file.txt",
    previousPath: string | null = null,
  ) => service.diff({ ...scope, amend, section, path, previousPath });
  const mutate = async (
    action: MutateChanges["action"],
    section: MutateChanges["section"],
    selection: ChangeSelection = { _tag: "All" },
    amend = false,
  ) =>
    service.mutate({
      ...scope,
      amend,
      revision: (await read(amend)).revision,
      action,
      section,
      selection,
    });
  const undo = ({ discarded }: ChangesMutated, amend = false) => {
    if (discarded === null) throw new Error("Nothing was discarded.");
    return service.undoDiscard({ ...scope, amend, discarded });
  };
  const ignore = (
    paths: readonly string[],
    target: IgnorePaths["target"] = "repository",
    untrack = false,
  ) => service.ignore({ ...scope, target, paths, untrack });
  const leaveAmend = async () =>
    service.leaveAmend({ ...scope, revision: (await read(true)).revision });
  return {
    directory,
    git,
    routes: environment.routes,
    service,
    scope,
    read,
    diff,
    mutate,
    undo,
    ignore,
    leaveAmend,
  };
}

export const numbered = (edits: Readonly<Record<number, string>> = {}) =>
  Array.from(
    { length: 30 },
    (_, index) => `${edits[index + 1] ?? `line ${index + 1}`}\n`,
  ).join("");
export const committed = { 2: "FIRST", 15: "SECOND" };
export async function amendFixture() {
  const f = await changesFixture();
  const file = join(f.directory, "file.txt");
  await writeFile(file, numbered());
  await f.git("commit", "-am", "Parent");
  await writeFile(file, numbered(committed));
  await writeFile(join(f.directory, "created.txt"), "created\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "Latest message");
  const stage = async (edits: Readonly<Record<number, string>>) => {
    await writeFile(file, numbered(edits));
    await f.git("add", "file.txt");
  };
  const lines = async (
    action: "unstage" | "discard",
    line: number | readonly number[],
    path = "file.txt",
  ) => {
    const { revision, before } = await f.diff("staged", true, path);
    return f.mutate(
      action,
      "staged",
      {
        _tag: "Lines",
        path,
        revision,
        lines: [line]
          .flat()
          .flatMap((number) =>
            before === null ? [`+${number}`] : [`-${number}`, `+${number}`],
          ),
      },
      true,
    );
  };
  const whole = (action: "unstage" | "discard", path = "file.txt") =>
    f.mutate(action, "staged", { _tag: "Files", paths: [path] }, true);
  const index = async (path = "file.txt") =>
    (await f.git("show", `:${path}`)).stdout;
  const commit = async (name = "HEAD") =>
    (await f.git("rev-parse", name)).stdout.trim();
  return { ...f, file, stage, lines, whole, index, commit };
}

export type AmendFixture = Awaited<ReturnType<typeof amendFixture>>;
export const startOperation = async (
  f: AmendFixture,
  operation: RouteInput<typeof RepositoryOperationsApi.start>["operation"],
) =>
  f.routes(RepositoryOperationsApi).start({
    ...f.scope,
    ...(await expectedCheckout(f.directory)),
    operation,
  });
