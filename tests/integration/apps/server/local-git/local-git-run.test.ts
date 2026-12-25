import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  afterAll,
  beforeAll,
  expect,
  it,
  onTestFinished,
  vi,
} from "vite-plus/test";
import { createLocalGitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { createRepository, gitWaitingForever } from "#tests-support/git.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

const git = createLocalGitCommandRunner();
let directory = "";

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "rebase-run-"));
  await createRepository(directory);
});

afterAll(async () => {
  await removeTemporaryDirectory(directory);
});

it("returns a rejected command's exit code and error output", async () => {
  const output = await git.run({
    arguments: ["rev-parse", "--verify", "refs/heads/missing"],
    directory,
  });

  expect(output.exitCode).toBe(128);
  expect(output.stderr).toContain("Needed a single revision");
});

it("fails instead of returning cut-off output when Git prints more than allowed", async () => {
  await expect(
    git.run({
      arguments: ["log", "--format=%H %s"],
      directory,
      maxOutputBytes: 8,
    }),
  ).rejects.toMatchObject({ reason: "OutputTooLarge" });
});

it("stops Git and everything it started when the deadline passes", async () => {
  await expect(
    git.run({
      arguments: gitWaitingForever,
      directory,
      timeoutMilliseconds: 1_000,
    }),
  ).rejects.toMatchObject({ reason: "Timeout" });
});

it("restarts the deadline whenever Git reports progress", async () => {
  fakeDeadlines();
  let reported = Promise.withResolvers<void>();
  const steps = async function* () {
    for (const step of ["1", "2", "3"]) {
      reported = Promise.withResolvers();
      yield step;
      await reported.promise;
      vi.advanceTimersByTime(600);
    }
  };

  const output = await git.run({
    arguments: ["-c", "alias.report=!cat >&2", "report"],
    directory,
    input: steps(),
    progress: () => reported.resolve(),
    timeoutMilliseconds: 1_000,
    timeoutRestartsOnProgress: true,
  });

  expect(output.exitCode).toBe(0);
});

it("reports a run stopped from Diagnostics", async () => {
  let stop = () => {};
  await expect(
    git.run({
      arguments: gitWaitingForever,
      directory,
      onSpawn: (_pid, stopRun) => {
        stop = stopRun;
      },
      progressStream: "stdout",
      progress: () => stop(),
    }),
  ).rejects.toMatchObject({
    reason: "Failed",
    detail: "Stopped from Diagnostics.",
  });
});

it("stops Git when a process it waits for ignores the request to stop", async () => {
  const passGracePeriod = fakeDeadlines();
  let stop = () => {};
  await expect(
    git.run({
      arguments: [
        "-c",
        "alias.stubborn=!trap '' TERM; echo ready; while :; do sleep 1; done",
        "stubborn",
      ],
      directory,
      onSpawn: (_pid, stopRun) => {
        stop = stopRun;
      },
      progressStream: "stdout",
      progress: () => {
        stop();
        passGracePeriod();
      },
    }),
  ).rejects.toMatchObject({ detail: "Stopped from Diagnostics." });
});

it("stops a hook that ignores the request and outlives Git", async () => {
  const passGracePeriod = fakeDeadlines();
  const hook = `process.on("SIGTERM", () => {}); console.error("hook " + process.pid); setInterval(() => {}, 1_000);`;
  await writeFile(
    join(directory, ".git", "hooks", "pre-commit"),
    `#!/bin/sh\nexec node -e '${hook}'\n`,
    { mode: 0o755 },
  );
  let stop = () => {};
  let hookProcess = 0;
  await expect(
    git.run({
      arguments: [
        "-c",
        "user.name=Rebase",
        "-c",
        "user.email=rebase@example.com",
        "commit",
        "--allow-empty",
        "-m",
        "stopped",
      ],
      directory,
      onSpawn: (_pid, stopRun) => {
        stop = stopRun;
      },
      progress: (text) => {
        hookProcess = Number(/hook (\d+)/.exec(text)?.[1]);
        stop();
        passGracePeriod();
      },
    }),
  ).rejects.toMatchObject({ detail: "Stopped from Diagnostics." });

  expect(hookProcess).toBeGreaterThan(0);
  await expect.poll(() => isRunning(hookProcess)).toBe(false);
});

it("runs in the requested directory when Rebase was started inside another repository", async () => {
  const other = join(directory, "other");
  await createRepository(other, { commits: ["other"] });
  vi.stubEnv(
    process.platform === "win32" ? "git_dir" : "GIT_DIR",
    join(other, ".git"),
  );
  vi.stubEnv("GIT_WORK_TREE", other);

  const output = await git.run({
    arguments: ["log", "--format=%s"],
    directory,
  });

  expect(output.stdout).toBe("initial\n");
});

it("keeps the configuration the user passes through the environment", async () => {
  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", "user.name");
  vi.stubEnv("GIT_CONFIG_VALUE_0", "From environment");

  const output = await git.run({
    arguments: ["config", "--get", "user.name"],
    directory,
  });

  expect(output.stdout).toBe("From environment\n");
});

it("keeps the locale of hooks and filters while Git answers in English", async () => {
  vi.stubEnv("LC_ALL", "en_US.UTF-8");
  vi.stubEnv("LANGUAGE", "de");

  const output = await git.run({
    arguments: [
      "-c",
      "alias.locale=!echo $LC_ALL,$LC_CTYPE,$LC_MESSAGES",
      "locale",
    ],
    directory,
  });

  expect(output.stdout).toBe(",en_US.UTF-8,C\n");
});

const outlived = `alias.outlived=!node -e "setInterval(() => console.log('late'), 100)" & node -e "process.stdout.write('x'.repeat(1_000_000))"`;

it("returns everything Git printed when a process it started outlives it", async () => {
  const output = await git.run({
    arguments: ["-c", outlived, "outlived"],
    directory,
  });

  expect(output.exitCode).toBe(0);
  expect(output.stdout.replaceAll("late\n", "")).toHaveLength(1_000_000);
});

it("streams everything Git printed to a slow reader when a process it started outlives it", async () => {
  let output = "";
  for await (const text of git.stream({
    arguments: ["-c", outlived, "outlived"],
    directory,
  })) {
    await setImmediate();
    output += text;
  }

  expect(output.replaceAll("late\n", "")).toHaveLength(1_000_000);
});

function fakeDeadlines() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const stopIsForced = process.platform === "win32";
  return () => {
    if (!stopIsForced) vi.advanceTimersByTime(5_000);
  };
}

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
