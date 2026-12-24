import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { environmentWithoutRepository } from "#server/adapters/local-git/git-environment.ts";
import type { ProcessMonitor } from "#server/features/diagnostics/process-monitor.ts";

const run = promisify(execFile);

export interface TerminalProcess {
  readonly write: (data: string) => void;
  readonly resize: (cols: number, rows: number) => void;
  readonly kill: () => void;
  readonly onData: (listener: (data: string) => void) => unknown;
  readonly onExit: (listener: () => void) => unknown;
  readonly command: () => Promise<string | undefined>;
  readonly folder: () => Promise<string | undefined>;
}

export type SpawnShell = (options: {
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
}) => Promise<TerminalProcess>;

export function shellSpawner(monitor: ProcessMonitor): SpawnShell {
  return async (options) => {
    const pty = await spawnShell(options);
    const { pid } = pty;
    const shell = basename(defaultShell().file);
    return {
      write: (data) => pty.write(data),
      resize: (cols, rows) => pty.resize(cols, rows),
      kill: () => pty.kill(),
      onData: pty.onData,
      onExit: (listener) => pty.onExit(listener),
      command: async () => {
        if (process.platform === "win32") return childCommand(monitor, pid);
        const foreground = await foregroundGroup(pid).catch(() => pid);
        return foreground > 0 && foreground !== pid
          ? commandName(pty.process)
          : undefined;
      },
      folder: async () =>
        commandName(pty.process) === shell
          ? shellFolder(pid).catch(() => undefined)
          : undefined,
    };
  };
}

async function foregroundGroup(pid: number) {
  if (process.platform !== "linux") {
    const { stdout } = await run("ps", ["-o", "tpgid=", "-p", String(pid)]);
    return Number(stdout);
  }
  const status = await readFile(`/proc/${pid}/stat`, "utf8");
  return Number(status.slice(status.lastIndexOf(")") + 2).split(" ")[5]);
}

async function childCommand(monitor: ProcessMonitor, pid: number) {
  const sample = await monitor.sample();
  if (sample === undefined) return "A command";
  return sample.processes
    .find(
      ({ name, parentPid }) =>
        parentPid === pid && name.toLowerCase() !== "conhost.exe",
    )
    ?.name.replace(/\.exe$/i, "");
}

async function shellFolder(pid: number) {
  if (process.platform === "linux") return readlink(`/proc/${pid}/cwd`);
  if (process.platform !== "darwin") return undefined;
  const { stdout } = await run("lsof", [
    "-a",
    "-d",
    "cwd",
    "-Fn",
    "-p",
    String(pid),
  ]);
  return /^n(.+)$/m.exec(stdout)?.[1];
}

function commandName(title: string) {
  return basename(title).slice(0, 100) || title;
}

const spawnShell = async ({ cwd, cols, rows }: Parameters<SpawnShell>[0]) => {
  const { spawn } = await import("@lydell/node-pty");
  const shell = defaultShell();
  const environment: Record<string, string | undefined> = {
    ...environmentWithoutRepository(),
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
  };
  delete environment.ELECTRON_RUN_AS_NODE;
  return spawn(shell.file, shell.args, {
    name: "xterm-256color",
    cwd,
    cols,
    rows,
    env: environment,
  });
};

function defaultShell(): { readonly file: string; readonly args: string[] } {
  if (process.platform === "win32") {
    const powershell = [
      join(
        process.env.ProgramFiles ?? "C:\\Program Files",
        "PowerShell",
        "7",
        "pwsh.exe",
      ),
      join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
    ].find((candidate) => existsSync(candidate));
    return powershell === undefined
      ? { file: process.env.ComSpec ?? "cmd.exe", args: [] }
      : { file: powershell, args: ["-NoLogo"] };
  }
  const shell =
    [process.env.SHELL, "/bin/zsh", "/bin/bash"].find(
      (candidate): candidate is string =>
        candidate !== undefined && candidate !== "" && existsSync(candidate),
    ) ?? "/bin/sh";
  return { file: shell, args: process.platform === "darwin" ? ["-l"] : [] };
}
