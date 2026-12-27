import { type ChildProcess, execFile, spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import type { Socket } from "node:net";
import { join } from "node:path";
import { pipeline, type Readable, type Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { setImmediate } from "node:timers/promises";
import { boundedDetail } from "#contracts/git/git-failures.contract.ts";
import { environmentWithoutRepository } from "#server/adapters/local-git/git-environment.ts";
import { gitOpensAppleDialog } from "#server/adapters/local-git/git-on-path.ts";

export interface GitCommand {
  readonly arguments: readonly string[];
  readonly directory: string;
  readonly environment?: Readonly<Record<string, string>>;
  readonly globalArguments?: readonly string[];
  readonly input?: string | AsyncIterable<string>;
  readonly indexFile?: string;
  readonly literalPathspecs?: boolean;
  readonly objectDirectory?: string;
  readonly outputEncoding?: "utf8" | "latin1";
  readonly maxOutputBytes?: number;
  readonly timeoutMilliseconds?: number;
  readonly timeoutRestartsOnProgress?: boolean;
  readonly progress?: (output: string) => void;
  readonly progressStream?: "stdout" | "stderr";
  readonly onSpawn?: (pid: number, stop: () => void) => void;
  readonly expectedExitCodes?: readonly number[];
  readonly signal?: AbortSignal;
}

export type GitCommandOptions = Omit<GitCommand, "arguments" | "directory">;

type GitStreamCommand = Omit<
  GitCommand,
  "outputEncoding" | "maxOutputBytes" | "progress" | "progressStream"
>;

type GitStreamOptions = Omit<GitStreamCommand, "arguments" | "directory">;

export interface GitCommandOutput {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

export interface GitFailed {
  readonly _tag: "GitFailed";
  readonly reason: "GitUnavailable" | "Timeout" | "OutputTooLarge" | "Failed";
  readonly detail: string;
  readonly exitCode?: number;
}

export interface GitCommandRunner {
  readonly run: (command: GitCommand) => Promise<GitCommandOutput>;
  readonly stream: (command: GitStreamCommand) => AsyncIterable<string>;
}

interface RepositoryGitOptions extends GitCommandOptions {
  readonly exitCodes?: readonly number[];
}

const defaultTimeoutMilliseconds = 30_000;
export const worktreeTimeoutMilliseconds = 600_000;
export const fullListing = {
  maxOutputBytes: 64 * 1_048_576,
  timeoutMilliseconds: 120_000,
};
const detached = process.platform !== "win32";
const defaultMaximumOutputBytes = 16 * 1_048_576;
const stopGraceMilliseconds = 5_000;
const progressLines = [
  /^[A-Z][a-z]+(?: (?:[a-z]+|LFS))*: +\d+% \(\d+\/\d+\)(?:, [\d.]+ (?:[KMG]i?B|B|bytes?)(?: \| [\d.]+ (?:[KMG]i?B|B|bytes?)\/s)?)?(?:, done\.)?$/,
  /^(?:Enumerating|Counting) objects: \d+(?:, done\.)?$/,
  /^Delta compression using up to \d+ threads?$/,
  /^Total \d+ \(delta \d+\), reused \d+ \(delta \d+\)/,
  /^Rebasing \(\d+\/\d+\)$/,
];

export function createLocalGitCommandRunner(): GitCommandRunner {
  return {
    run: async (command) => {
      await requireGit();
      return runLocalGitCommand(command);
    },
    stream: async function* (command) {
      await requireGit();
      yield* streamLocalGitCommand(command);
    },
  };
}

async function requireGit() {
  if (await gitOpensAppleDialog()) throw gitFailed("GitUnavailable");
}

export async function runRepositoryGit(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  options: RepositoryGitOptions = {},
) {
  return (await runRepositoryGitOutput(git, directory, args, options)).stdout;
}

export async function runRepositoryGitBytes(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  options: RepositoryGitOptions = {},
) {
  return Buffer.from(
    await runRepositoryGit(git, directory, args, {
      ...options,
      outputEncoding: "latin1",
    }),
    "latin1",
  );
}

export async function runRepositoryGitOutput(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  { exitCodes = [0], ...options }: RepositoryGitOptions = {},
) {
  const output = await git.run({
    ...options,
    directory,
    arguments: args,
    expectedExitCodes: exitCodes,
  });
  if (!exitCodes.includes(output.exitCode))
    throw rejectedByGit(output.exitCode, output.stderr);
  return output;
}

export function streamRepositoryGit(
  git: GitCommandRunner,
  directory: string,
  args: readonly string[],
  options: GitStreamOptions = {},
) {
  return git.stream({ ...options, directory, arguments: args });
}

export async function readGitCommonDirectory(
  git: GitCommandRunner,
  directory: string,
  options: GitCommandOptions = {},
) {
  return (
    await runRepositoryGit(
      git,
      directory,
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      options,
    )
  ).trim();
}

export function cacheByGitEntry<Value>(
  read: (directory: string) => Promise<Value>,
) {
  const entries = new Map<
    string,
    { readonly identity: string; readonly value: Promise<Value> }
  >();
  return {
    read: async (directory: string) => {
      const identity = await readGitEntryIdentity(directory);
      if (identity === undefined) return read(directory);
      const cached = entries.get(directory);
      if (cached?.identity === identity) return cached.value;
      const value = read(directory);
      entries.set(directory, { identity, value });
      value.catch(() => {
        if (entries.get(directory)?.value === value) entries.delete(directory);
      });
      return value;
    },
    forget: (directory: string) => {
      entries.delete(directory);
    },
  };
}

function readGitEntryIdentity(directory: string) {
  return lstat(join(directory, ".git"), { bigint: true }).then(
    (info) =>
      info.isDirectory()
        ? `${info.dev}:${info.ino}:${info.birthtimeNs}`
        : `${info.dev}:${info.ino}:${info.ctimeNs}`,
    () => undefined,
  );
}

export function isGitRejection(failure: GitFailed) {
  return failure.exitCode !== undefined;
}

export function isGitFailed(error: unknown): error is GitFailed {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "GitFailed"
  );
}

export function gitFailed(
  reason: GitFailed["reason"],
  detail = `Git could not complete the operation (${reason}).`,
): GitFailed {
  return {
    _tag: "GitFailed",
    reason,
    detail: boundedDetail(detail),
  };
}

function rejectedByGit(exitCode: number, stderr: string): GitFailed {
  return {
    ...gitFailed("Failed", stderr.trim() || "Git rejected the operation."),
    exitCode,
  };
}

async function runLocalGitCommand(
  command: GitCommand,
): Promise<GitCommandOutput> {
  command.signal?.throwIfAborted();
  const limit = command.maxOutputBytes ?? defaultMaximumOutputBytes;
  const git = startGit(command, limit);
  const output = collectOutput(git.child.stdout, limit, () =>
    git.stop("OutputTooLarge"),
  );
  const { progress } = command;
  if (progress !== undefined) {
    const decoder = new StringDecoder("utf8");
    const stream =
      command.progressStream === "stdout" ? git.child.stdout : git.child.stderr;
    stream.on("data", (chunk: Buffer) => {
      const text = decoder.write(chunk);
      if (text !== "") progress(text);
    });
  }
  const exitCode = await git.exit;
  const stderr = git.stderr();
  return {
    exitCode,
    stdout: Buffer.concat(output).toString(command.outputEncoding ?? "utf8"),
    stderr:
      progress === undefined || command.progressStream === "stdout"
        ? stderr
        : withoutProgress(stderr),
  };
}

async function* streamLocalGitCommand(command: GitStreamCommand) {
  command.signal?.throwIfAborted();
  const git = startGit(command);
  try {
    const decoder = new StringDecoder("utf8");
    try {
      for await (const chunk of git.child.stdout as AsyncIterable<Buffer>) {
        const text = decoder.write(chunk);
        if (text !== "") yield text;
        git.closeDrainedOutput();
      }
    } catch {
      if (!git.drained()) {
        git.stop("Failed");
        await git.exit;
        throw gitFailed("Failed");
      }
    }
    const rest = decoder.end();
    if (rest !== "") yield rest;
    const exitCode = await git.exit;
    if (exitCode !== 0) throw rejectedByGit(exitCode, git.stderr());
  } finally {
    git.stop("Failed");
    await git.exit.catch(() => undefined);
  }
}

function startGit(command: GitStreamCommand, outputLimit?: number) {
  const child = spawn("git", gitArguments(command), {
    detached,
    env: gitEnvironment(command),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdin.once("error", () => undefined);
  let ended: GitFailed["reason"] | "Stopped" | undefined;
  let inputFailure: { readonly cause: unknown } | undefined;
  const stop = (reason: GitFailed["reason"] | "Stopped") => {
    if (ended !== undefined || !running(child)) return;
    ended = reason;
    killGit(child);
  };
  if (typeof command.input === "object")
    pipeInput(child.stdin, command.input, (cause) => {
      inputFailure = { cause };
      stop("Failed");
    });
  else child.stdin.end(command.input);
  const abort = () => stop("Failed");
  command.signal?.addEventListener("abort", abort, { once: true });
  const deadline = setTimeout(
    () => stop("Timeout"),
    command.timeoutMilliseconds ?? defaultTimeoutMilliseconds,
  );
  if (command.timeoutRestartsOnProgress)
    child.stderr.on("data", () => deadline.refresh());
  const errorOutput = collectOutput(
    child.stderr,
    outputLimit ?? defaultMaximumOutputBytes,
    () => {
      if (outputLimit !== undefined) stop("OutputTooLarge");
    },
  );
  const stopped = () => ended !== undefined;
  const output = closeAfterExit(child, child.stdout as Socket, stopped);
  closeAfterExit(child, child.stderr as Socket, stopped);
  const exit = new Promise<number>((resolve, reject) => {
    child.once("error", (cause: NodeJS.ErrnoException) =>
      reject(gitFailed(cause.code === "ENOENT" ? "GitUnavailable" : "Failed")),
    );
    child.once("close", (code) => {
      if (command.signal?.aborted) reject(command.signal.reason);
      else if (inputFailure !== undefined) reject(inputFailure.cause);
      else if (ended === "Stopped")
        reject(gitFailed("Failed", "Stopped from Diagnostics."));
      else if (ended !== undefined) reject(gitFailed(ended));
      else if (code === null) reject(gitFailed("Failed"));
      else resolve(code);
    });
  }).finally(() => {
    clearTimeout(deadline);
    command.signal?.removeEventListener("abort", abort);
  });
  exit.catch(() => undefined);
  if (child.pid !== undefined)
    command.onSpawn?.(child.pid, () => stop("Stopped"));
  return {
    child,
    closeDrainedOutput: output.closeDrained,
    drained: output.drained,
    exit,
    stop,
    stderr: () => Buffer.concat(errorOutput).toString("utf8"),
  };
}

function collectOutput(
  stream: Readable,
  limit: number,
  overflow: () => void,
): readonly Buffer[] {
  const chunks: Buffer[] = [];
  let bytes = 0;
  stream.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > limit) overflow();
    else chunks.push(chunk);
  });
  return chunks;
}

function pipeInput(
  stdin: Writable,
  input: AsyncIterable<string>,
  failed: (cause: unknown) => void,
) {
  pipeline(
    async function* () {
      try {
        yield* input;
      } catch (cause) {
        failed(cause);
        throw cause;
      }
    },
    stdin,
    () => undefined,
  );
}

function running(child: ChildProcess) {
  return (
    !exited(child) ||
    child.stdout?.closed !== true ||
    child.stderr?.closed !== true
  );
}

function closeAfterExit(
  child: ChildProcess,
  output: Socket,
  stopped: () => boolean,
) {
  let checking = false;
  let drained = false;
  const close = async () => {
    if (checking || output.readableLength > 0) return;
    checking = true;
    let received: number;
    do {
      received = output.bytesRead;
      await setImmediate();
      await setImmediate();
      if (output.destroyed || stopped() || output.readableLength > 0) {
        checking = false;
        return;
      }
    } while (received !== output.bytesRead);
    drained = true;
    output.destroy();
  };
  child.once("exit", () => void close());
  return {
    closeDrained: () => {
      if (exited(child)) void close();
    },
    drained: () => drained,
  };
}

function exited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null;
}

function killGit(child: ChildProcess) {
  const force = setTimeout(() => {
    signalGit(child, "SIGKILL");
    child.stderr?.destroy();
  }, stopGraceMilliseconds);
  child.once("close", () => {
    clearTimeout(force);
    signalGit(child, "SIGKILL");
  });
  child.stdout?.destroy();
  if (process.platform === "win32" && child.pid !== undefined)
    execFile(
      "taskkill",
      ["/pid", String(child.pid), "/T", "/F"],
      { windowsHide: true },
      () => undefined,
    );
  else signalGit(child, "SIGTERM");
}

function signalGit(child: ChildProcess, signal: NodeJS.Signals) {
  if (detached && child.pid !== undefined)
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {}
  child.kill(signal);
}

function withoutProgress(stderr: string) {
  return stderr
    .split("\n")
    .flatMap((line) => {
      const kept = line
        .split("\r")
        .filter((segment) => segment !== "" && !isProgressLine(segment));
      return kept.length === 0 && line !== "" ? [] : [kept.join("\n")];
    })
    .join("\n");
}

function isProgressLine(segment: string) {
  const line = segment.replace(/^remote: /, "").trimEnd();
  return progressLines.some((pattern) => pattern.test(line));
}

function gitArguments(command: GitCommand) {
  return [
    "-C",
    command.directory,
    ...(command.literalPathspecs === false ? [] : ["--literal-pathspecs"]),
    ...(command.globalArguments ?? []),
    ...command.arguments,
  ];
}

function gitEnvironment(command: GitCommand) {
  const locale = process.env.LC_ALL;
  return {
    ...environmentWithoutRepository("GIT_SEQUENCE_EDITOR", "GPG_TTY", "LC_ALL"),
    ...(locale ? { LC_CTYPE: locale } : {}),
    ...command.environment,
    GIT_EDITOR: "true",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    LC_MESSAGES: "C",
    ...(command.indexFile === undefined
      ? {}
      : { GIT_INDEX_FILE: command.indexFile }),
    ...(command.objectDirectory === undefined
      ? {}
      : { GIT_OBJECT_DIRECTORY: command.objectDirectory }),
  };
}
