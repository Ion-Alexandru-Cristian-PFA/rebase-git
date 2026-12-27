import { randomUUID } from "node:crypto";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type {
  CloseTerminal,
  OpenTerminal,
  Terminal,
  TerminalBusy,
  TerminalOutput,
  Terminals,
  TerminalUnavailable,
} from "#contracts/terminal/terminal.contract.ts";
import type {
  SpawnShell,
  TerminalProcess,
} from "#server/features/terminal/terminal-process.ts";

const historyLimit = 1_048_576;
const frameLimit = 65_536;
const exited: TerminalOutput = { _tag: "Exited" };

interface TerminalSession extends WorktreeScope {
  readonly id: string;
  readonly number: number;
  readonly process: TerminalProcess;
  readonly history: TerminalHistory;
  readonly listeners: Set<() => void>;
  delivered: number;
  exited: boolean;
  folder: string | undefined;
  typing: boolean;
  moving: boolean;
  reading: boolean;
}

export type TerminalSessions = ReturnType<typeof createTerminalSessions>;

export function createTerminalSessions(
  spawn: SpawnShell,
  changed: (repositoryId: string) => void,
) {
  const sessions = new Map<string, TerminalSession>();
  const inWorktree = ({ repositoryId, worktreePath }: WorktreeScope) =>
    [...sessions.values()].filter(
      (session) =>
        session.repositoryId === repositoryId &&
        session.worktreePath === worktreePath,
    );
  const finish = (session: TerminalSession) => {
    if (!sessions.delete(session.id)) return;
    session.exited = true;
    for (const wake of session.listeners) wake();
    changed(session.repositoryId);
  };
  const followFolder = async (session: TerminalSession) => {
    session.moving = true;
    if (session.reading) return;
    session.reading = true;
    while (session.moving && !session.exited) {
      session.moving = false;
      const folder = await session.process.folder();
      if (folder === undefined || folder === session.folder) continue;
      session.folder = folder;
      changed(session.repositoryId);
    }
    session.reading = false;
  };
  const start = (
    { cols, rows, ...worktree }: OpenTerminal,
    process: TerminalProcess,
  ): Terminal => {
    const used = new Set(inWorktree(worktree).map(({ number }) => number));
    let number = 1;
    while (used.has(number)) number += 1;
    const session: TerminalSession = {
      id: randomUUID(),
      number,
      ...worktree,
      process,
      history: terminalHistory(historyLimit, frameLimit),
      listeners: new Set(),
      delivered: 0,
      exited: false,
      folder: undefined,
      typing: false,
      moving: false,
      reading: false,
    };
    sessions.set(session.id, session);
    process.onData((data) => {
      session.history.append(data);
      for (const wake of session.listeners) wake();
      if (!session.typing) void followFolder(session);
    });
    process.onExit(() => finish(session));
    changed(worktree.repositoryId);
    return { id: session.id, number };
  };
  return {
    busy: () => sessions.size > 0,
    runningCommand: async () => {
      const commands = await Promise.all(
        [...sessions.values()].map(({ process }) => process.command()),
      );
      return commands.some((command) => command !== undefined);
    },
    list: (worktree: WorktreeScope): Terminals => ({
      terminals: inWorktree(worktree).map(({ id, number, folder }) => ({
        id,
        number,
        ...(folder === undefined ? {} : { folder }),
      })),
    }),
    open: async (input: OpenTerminal) => {
      let process: TerminalProcess;
      try {
        process = await spawn({
          cwd: input.worktreePath,
          cols: input.cols,
          rows: input.rows,
        });
      } catch (error) {
        throw {
          _tag: "TerminalUnavailable",
          detail: error instanceof Error ? error.message : String(error),
        } satisfies TerminalUnavailable;
      }
      return start(input, process);
    },
    write: (id: string, data: string) => {
      const session = sessions.get(id);
      if (session === undefined) return;
      session.typing = !data.includes("\r");
      ignoreClosed(() => session.process.write(data));
    },
    resize: (id: string, cols: number, rows: number) =>
      ignoreClosed(() => sessions.get(id)?.process.resize(cols, rows)),
    closeTerminal: async ({
      id,
      repositoryId,
      worktreePath,
      stop,
    }: CloseTerminal) => {
      const session = sessions.get(id);
      if (
        session === undefined ||
        session.repositoryId !== repositoryId ||
        session.worktreePath !== worktreePath
      )
        return;
      const command = await session.process.command();
      if (command !== undefined && command !== stop)
        throw { _tag: "TerminalBusy", command } satisfies TerminalBusy;
      finish(session);
      ignoreClosed(() => session.process.kill());
    },
    attach: async function* (
      id: string,
      since: number,
      signal: AbortSignal,
    ): AsyncGenerator<TerminalOutput> {
      const session = sessions.get(id);
      if (session === undefined) {
        yield exited;
        return;
      }
      let wake: (() => void) | undefined;
      const listener = () => wake?.();
      session.listeners.add(listener);
      signal.addEventListener("abort", listener);
      const replayEnd = session.delivered;
      let cursor = since;
      try {
        while (!signal.aborted) {
          if (cursor !== session.history.end) {
            const output = session.history.read(cursor, replayEnd);
            cursor = output.end;
            session.delivered = Math.max(session.delivered, cursor);
            yield output;
            continue;
          }
          if (session.exited) {
            yield exited;
            return;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        session.listeners.delete(listener);
        signal.removeEventListener("abort", listener);
      }
    },
    close: () => {
      for (const session of [...sessions.values()]) {
        sessions.delete(session.id);
        ignoreClosed(() => session.process.kill());
      }
    },
  };
}

export type TerminalHistory = ReturnType<typeof terminalHistory>;

export function terminalHistory(limit: number, frameLimit: number) {
  const chunks: string[] = [];
  let head = 0;
  let start = 0;
  let length = 0;
  const dropHead = (chunk: string, count: number) => {
    start += count;
    length -= count;
    if (count < chunk.length) {
      chunks[head] = chunk.slice(count);
      return;
    }
    chunks[head] = "";
    head += 1;
    if (head * 2 < chunks.length) return;
    chunks.splice(0, head);
    head = 0;
  };
  return {
    get end() {
      return start + length;
    },
    append: (data: string) => {
      chunks.push(data);
      length += data.length;
      let excess = length - limit;
      if (excess <= 0) return;
      let first = chunks[head] ?? "";
      while (first.length <= excess) {
        dropHead(first, first.length);
        excess -= first.length;
        first = chunks[head] ?? "";
      }
      const lineStart = first.indexOf("\n", excess) + 1;
      const cut = lineStart > 0 ? lineStart : excess;
      if (cut > 0) dropHead(first, cut);
    },
    read: (
      since: number,
      replayEnd = 0,
    ): Extract<TerminalOutput, { readonly _tag: "Output" | "Reset" }> => {
      const end = start + length;
      const reset = since < start || since > end;
      const from = reset ? start : since;
      const replayed = from < replayEnd;
      const available = (replayed ? replayEnd : end) - from;
      const maximum = reset ? available : Math.min(available, frameLimit);
      let index = chunks.length;
      let offset = end;
      while (offset > from) {
        index -= 1;
        offset -= chunks[index]?.length ?? 0;
      }
      const parts: string[] = [];
      let size = 0;
      for (; index < chunks.length && size < maximum; index += 1) {
        const chunk = chunks[index] ?? "";
        const part = chunk.slice(from + size - offset, from + maximum - offset);
        offset += chunk.length;
        parts.push(part);
        size += part.length;
      }
      return {
        _tag: reset ? "Reset" : "Output",
        data: parts.join(""),
        end: from + size,
        replayed,
      };
    },
  };
}

function ignoreClosed(action: () => void) {
  try {
    action();
  } catch {}
}
