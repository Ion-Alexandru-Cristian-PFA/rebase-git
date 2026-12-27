import { spawn } from "node:child_process";
import { hostname, userInfo } from "node:os";
import type {
  GitInstallerDescription,
  GitInstallProgress,
  GitInstallRejected,
} from "#contracts/git-installation/git-installation.contract.ts";

export type ReportProgress = (progress: GitInstallProgress) => void;

export interface FoundGit {
  readonly path: string;
  readonly version: string;
  readonly supported: boolean;
}

export interface GitInstaller {
  readonly source: GitInstallerDescription["source"];
  readonly asRoot: boolean;
  readonly newestVersion: () => Promise<string | null | undefined>;
  readonly install: (options: {
    readonly root: RunAsRoot;
    readonly report: ReportProgress;
  }) => Promise<void>;
}

export type RunAsRoot = (
  script: string,
  onLine: (line: string) => void,
) => Promise<void>;

interface ProcessOptions {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly input?: string;
  readonly onLine?: (line: string) => void;
  readonly timeoutMilliseconds?: number;
}

interface ProcessResult {
  readonly exitCode: number | undefined;
  readonly output: string;
}

export type RootAccess = "Direct" | "Sudo" | "Wsl" | "Password";

const keptOutputLines = 20;
const probeDeadline = { timeoutMilliseconds: 10_000 };
const lookupDeadlineMilliseconds = 3 * 60_000;
const started = "REBASE_INSTALL_STARTED";

export async function findRootAccess(): Promise<RootAccess | undefined> {
  if (process.getuid?.() === 0) return "Direct";
  const [sudo, wsl] = await Promise.all([
    runProcess("sudo", ["-n", "sh", "-c", "true"], probeDeadline),
    process.env.WSL_DISTRO_NAME === undefined
      ? undefined
      : runProcess("wsl.exe", wslArguments("true"), probeDeadline),
  ]);
  if (sudo.exitCode === 0) return "Sudo";
  if (wsl?.exitCode === 0) return "Wsl";
  return sudo.exitCode === undefined ? undefined : "Password";
}

export function passwordOwner() {
  return { user: userInfo().username, machine: hostname() };
}

export function rootRunner(
  access: RootAccess,
  password: string | null,
  onStarted: () => void,
): RunAsRoot {
  return async (script, onLine) => {
    if (access === "Password" && password === null)
      throw installRejected("PasswordNeeded", "");
    let running = false;
    const [command, args, input] = rootCommand(access, script, password);
    const result = await runProcess(command, args, {
      input,
      onLine: (line) => {
        if (running) onLine(line);
        else if (line === started) {
          running = true;
          onStarted();
        }
      },
    });
    if (result.exitCode === 0) return;
    if (running || access !== "Password") throw installFailed(result.output);
    throw installRejected(
      /not in the sudoers|not allowed|may not run|can't do that/i.test(
        result.output,
      )
        ? "NotAllowed"
        : "WrongPassword",
      result.output,
    );
  };
}

export function runProcess(
  command: string,
  args: readonly string[],
  {
    environment = {},
    input = "",
    onLine,
    timeoutMilliseconds,
  }: ProcessOptions = {},
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      detached: process.platform !== "win32",
      env: { ...process.env, LC_ALL: "C", ...environment },
      timeout: timeoutMilliseconds,
      windowsHide: true,
    });
    const kept: string[] = [];
    const accept = (line: string) => {
      if (line.trim() === "" || line === started) {
        onLine?.(line);
        return;
      }
      if (!/^(?:dl|pm)status:/.test(line)) kept.push(line);
      if (kept.length > keptOutputLines) kept.shift();
      onLine?.(line);
    };
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      stream.setEncoding("utf8").on("data", (text: string) => {
        const lines = `${rest}${text}`.split(/[\r\n]+/);
        rest = lines.pop() ?? "";
        for (const line of lines) accept(line);
      });
      stream.once("end", () => accept(rest));
    }
    child.stdin.once("error", () => undefined);
    child.stdin.end(input);
    child.once("error", (error) =>
      resolve({ exitCode: undefined, output: error.message }),
    );
    child.once("close", (exitCode) =>
      resolve({ exitCode: exitCode ?? -1, output: kept.join("\n") }),
    );
  });
}

export async function outputOf(command: string, args: readonly string[]) {
  const lines: string[] = [];
  const { exitCode } = await runProcess(command, args, {
    onLine: (line) => lines.push(line),
    timeoutMilliseconds: lookupDeadlineMilliseconds,
  });
  return { exitCode, stdout: lines.join("\n") };
}

export function installRejected(
  reason: GitInstallRejected["reason"],
  detail: string,
): GitInstallRejected {
  return {
    _tag: "GitInstallRejected",
    reason,
    detail: detail.slice(-16_384),
  };
}

export const installFailed = (detail: string) =>
  installRejected("Failed", detail);

export function countedPercent(done: number, total: number) {
  return total === 0
    ? null
    : Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

function rootCommand(
  access: RootAccess,
  script: string,
  password: string | null,
): readonly [string, readonly string[], string] {
  const marked = `echo ${started}\nexec </dev/null\n${script}`;
  switch (access) {
    case "Direct":
      return ["sh", ["-c", marked], ""];
    case "Sudo":
      return ["sudo", ["-n", "sh", "-c", marked], ""];
    case "Password":
      return [
        "sudo",
        ["-S", "-k", "-p", "", "sh", "-c", marked],
        `${password ?? ""}\n`,
      ];
    case "Wsl":
      return [
        "wsl.exe",
        wslArguments("sh"),
        `{\necho ${started}\n${script}\n} </dev/null\n`,
      ];
  }
}

function wslArguments(command: string) {
  return ["-d", process.env.WSL_DISTRO_NAME ?? "", "-u", "root", "-e", command];
}
