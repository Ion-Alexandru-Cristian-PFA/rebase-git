import { chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { GitInstallationApi } from "#contracts/git-installation/git-installation.contract.ts";
import { openTestEnvironment } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe.runIf(process.platform === "linux")("installing Git with sudo", () => {
  it("installs only with the right password and reports progress to every window", async () => {
    const published: unknown[] = [];
    const environment = await openTestEnvironment({
      events: (events) => ({
        ...events,
        publishChanged: (repositoryIds, kind) => {
          published.push(kind);
          return events.publishChanged(repositoryIds, kind);
        },
      }),
    });
    const { read, install } = environment.routes(GitInstallationApi);
    await computerWithoutGit();

    expect((await read()).git).toMatchObject({
      _tag: "Missing",
      installer: { passwordFor: { user: expect.any(String) } },
    });
    await expect(install({ password: "wrong" })).rejects.toMatchObject({
      _tag: "GitInstallRejected",
      reason: "WrongPassword",
    });
    expect(published).toEqual([]);

    expect(await install({ password: "right" })).toEqual({
      git: { _tag: "Ready", version: "2.99.0" },
      update: null,
      progress: null,
    });
    expect(published).toContain("GitInstallation");
  });
});

async function computerWithoutGit() {
  const directory = await mkdtemp(join(tmpdir(), "rebase-without-git-"));
  onTestFinished(() => removeTemporaryDirectory(directory));
  const programs = join(directory, "bin");
  await mkdir(programs);
  const program = async (name: string, script: string) => {
    await writeFile(join(programs, name), `#!/bin/sh\n${script}\n`);
    await chmod(join(programs, name), 0o755);
  };
  await program(
    "sudo",
    [
      '[ "$1" = -n ] && exit 1',
      "read -r password",
      '[ "$password" = right ] || { echo "Sorry, try again." >&2; exit 1; }',
      "shift 4",
      "PATH=$PATH:/usr/bin:/bin",
      'exec "$@"',
    ].join("\n"),
  );
  await program(
    "apt-get",
    [
      '[ "$1" = install ] || exit 0',
      "echo pmstatus:git:50.0:Unpacking",
      'cd "$(dirname "$0")"',
      "printf '#!/bin/sh\\necho git version 2.99.0\\n' > git",
      "chmod +x git",
    ].join("\n"),
  );
  await program("add-apt-repository", "exit 0");
  vi.spyOn(process, "getuid").mockReturnValue(1_000);
  vi.stubEnv("PATH", programs);
  vi.stubEnv("WSL_DISTRO_NAME", undefined);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
}
