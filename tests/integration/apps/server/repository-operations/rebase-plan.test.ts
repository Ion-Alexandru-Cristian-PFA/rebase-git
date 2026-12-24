import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  type PlanStep,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import {
  createRebaseRepository,
  expectedCheckout,
  git,
} from "#tests-support/git.ts";
import { openTestEnvironment } from "#tests-support/server.ts";

const exec = promisify(execFile);

async function fixture(wrap?: (runner: GitCommandRunner) => GitCommandRunner) {
  const environment = await openTestEnvironment({ git: wrap });
  const directory = await createRebaseRepository(environment.home);
  const repositoryId = (await environment.remember(directory)).id;
  const service = environment.routes(RepositoryOperationsApi);
  const scope = { repositoryId, worktreePath: directory };
  const tip = (ref: string) => git(directory, "rev-parse", ref);
  const [one, file, shared] = await Promise.all(
    ["topic~2", "topic~1", "topic"].map(tip),
  );
  const commits = { one, file, shared } as Record<
    "one" | "file" | "shared",
    string
  >;
  const step = (
    name: keyof typeof commits,
    action: PlanStep["action"],
    message: string | null = null,
  ): PlanStep => ({ commit: commits[name], action, message });
  const base = { ref: null, commit: await tip("topic~3") };
  const start = async (
    plan: readonly PlanStep[],
    onto: { ref: string | null; commit: string } = base,
  ) =>
    service.start({
      ...scope,
      ...(await expectedCheckout(directory)),
      operation: { _tag: "Rebase", onto, stash: false, plan },
    });
  const execute = async (action: "continue" | "abort") =>
    service.execute({
      ...scope,
      revision: (await service.read(scope)).revision,
      action,
    });
  const log = () =>
    git(
      directory,
      "log",
      "--date=raw",
      "--format=%s|%an|%ae|%ad",
      "main~2..topic",
    );
  const read = () => service.read(scope);
  return { directory, tip, step, start, execute, read, log };
}

describe("Rebase with an edited plan", () => {
  it("uses the reviewed base if the target branch advances after validation", async () => {
    const f = await fixture((runner) => ({
      ...runner,
      run: async (command) => {
        if (command.arguments[0] === "rebase")
          await git(command.directory, "branch", "-f", "side", "merged");
        return runner.run(command);
      },
    }));
    const onto = { ref: "side", commit: await f.tip("side") };
    await f.start(
      [f.step("one", "pick"), f.step("file", "drop"), f.step("shared", "drop")],
      onto,
    );
    expect(await f.tip("topic^")).toBe(onto.commit);
  });

  it("rewords, squashes into one message and reorders without opening an editor", async () => {
    const f = await fixture();
    await git(f.directory, "config", "rebase.missingCommitsCheck", "error");
    expect(
      (
        await f.start([
          f.step("shared", "reword", "#12 Shared change, reworded"),
          f.step("one", "pick", "One and file\n\nFolded together"),
          f.step("file", "squash"),
        ])
      ).outcome,
    ).toBe("Rebased");
    expect(await f.log()).toBe(
      [
        "One and file|Ada|ada@example.test|1600000000 +0300",
        "#12 Shared change, reworded|Grace|grace@example.test|1500000000 -0700",
      ].join("\n"),
    );
    expect(await git(f.directory, "log", "-1", "--format=%b", "topic")).toBe(
      "Folded together",
    );
    expect(await readFile(join(f.directory, "file.txt"), "utf8")).toBe(
      "topic\n",
    );
  });

  it("plans signed commits when Git is set to show signatures", async () => {
    const f = await fixture();
    const key = join(f.directory, ".git", "signer");
    await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
    await git(f.directory, "config", "gpg.format", "ssh");
    await git(f.directory, "config", "user.signingkey", `${key}.pub`);
    await git(f.directory, "commit", "--amend", "--no-edit", "-S");
    const commit = await f.tip("topic");
    await git(f.directory, "config", "log.showSignature", "true");

    await f.start([
      f.step("one", "pick"),
      { ...f.step("shared", "reword", "Reworded"), commit },
      f.step("file", "drop"),
    ]);

    expect(
      await git(f.directory, "log", "--no-show-signature", "-1", "--format=%s"),
    ).toBe("Reworded");
  });

  it("drops a commit and folds a fixup into the commit below it, whatever sequence editor the environment names", async () => {
    const f = await fixture();
    vi.stubEnv("GIT_SEQUENCE_EDITOR", "true");
    await f.start([
      f.step("shared", "pick"),
      f.step("file", "fixup"),
      f.step("one", "drop"),
    ]);
    expect(await f.log()).toBe(
      "shared change|Grace|grace@example.test|1500000000 -0700",
    );
    expect(
      await git(f.directory, "ls-files", "one.txt", "file.txt", "shared.txt"),
    ).toBe("file.txt\nshared.txt");
  });

  it("leaves the branch at the base when every commit above it is dropped", async () => {
    const f = await fixture();
    await f.start([
      f.step("one", "drop"),
      f.step("file", "drop"),
      f.step("shared", "drop"),
    ]);
    expect(await f.tip("topic")).toBe(await f.tip("main~2"));
  });

  it("stops at an edit, reports the plan, and finishes through the shared lifecycle", async () => {
    const f = await fixture();
    const started = await f.start([
      f.step("one", "edit"),
      f.step("file", "reword", "File, reworded"),
      f.step("shared", "pick"),
    ]);
    expect(started).toMatchObject({
      outcome: "Stopped",
      operation: {
        kind: "rebase",
        phase: "edit",
        editing: await f.tip("HEAD"),
        progress: { current: 1, total: 3 },
        steps: [
          { action: "edit", subject: "topic one", done: true },
          { action: "pick", subject: "File, reworded", done: false },
          { action: "pick", subject: "shared change", done: false },
        ],
      },
    });
    await git(f.directory, "commit", "--amend", "-m", "Edited");
    expect((await f.read()).editing).toBeNull();
    expect((await f.execute("continue")).kind).toBe("idle");
    expect(await git(f.directory, "log", "--format=%s", "-2")).toBe(
      "shared change\nFile, reworded",
    );
  });

  it("stops on a conflict and aborts back to the starting tip", async () => {
    const f = await fixture();
    const started = await f.tip("topic");
    expect(
      (
        await f.start(
          [
            f.step("one", "pick"),
            f.step("file", "pick"),
            f.step("shared", "drop"),
          ],
          { ref: "main", commit: await f.tip("main") },
        )
      ).operation.phase,
    ).toBe("conflicts");
    expect((await f.execute("abort")).kind).toBe("idle");
    expect(await f.tip("topic")).toBe(started);
  });

  it("keeps a new message with its commit when Git drops that commit as already applied", async () => {
    const f = await fixture();
    await f.start(
      [
        f.step("one", "pick"),
        f.step("file", "drop"),
        f.step("shared", "reword", "Shared, reworded"),
      ],
      { ref: "main", commit: await f.tip("main") },
    );
    expect(await git(f.directory, "log", "--format=%s", "main..topic")).toBe(
      "topic one",
    );
  });

  it("refuses plans that miss a commit or fold into nothing, without running Git", async () => {
    const f = await fixture();
    const started = await f.tip("topic");
    await expect(
      f.start([f.step("one", "pick"), f.step("file", "pick")]),
    ).rejects.toMatchObject({ reason: "Stale" });
    await expect(
      f.start([
        f.step("one", "squash"),
        f.step("file", "pick"),
        f.step("shared", "pick"),
      ]),
    ).rejects.toMatchObject({ reason: "Incompatible" });
    await expect(
      f.start([
        f.step("one", "reword"),
        f.step("file", "pick"),
        f.step("shared", "pick"),
      ]),
    ).rejects.toMatchObject({ reason: "Incompatible" });
    expect(await f.tip("topic")).toBe(started);
  });
});
