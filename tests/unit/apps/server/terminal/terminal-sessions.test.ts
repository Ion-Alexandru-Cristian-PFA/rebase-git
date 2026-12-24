import { describe, expect, it, vi } from "vite-plus/test";
import type { TerminalOutput } from "#contracts/terminal/terminal.contract.ts";
import {
  createTerminalSessions,
  terminalHistory,
} from "#server/features/terminal/terminal-sessions.ts";
import { fakeTerminalProcess } from "#tests-support/terminals.ts";

const repositoryId = "00000000-0000-4000-8000-000000000001";
const main = { repositoryId, worktreePath: "/repo" };
const topic = { repositoryId, worktreePath: "/repo.worktrees/topic" };
const size = { cols: 80, rows: 24 };

function sessions() {
  const processes: ReturnType<typeof fakeTerminalProcess>[] = [];
  const changed: string[] = [];
  const terminals = createTerminalSessions(
    async () => {
      const process = fakeTerminalProcess();
      processes.push(process);
      return process;
    },
    (id) => changed.push(id),
  );
  const open = (worktree: typeof main) =>
    terminals.open({ ...worktree, ...size });
  const read = async (id: string, since: number, count: number) => {
    const outputs: TerminalOutput[] = [];
    for await (const output of terminals.attach(
      id,
      since,
      new AbortController().signal,
    )) {
      outputs.push(output);
      if (outputs.length === count) break;
    }
    return outputs;
  };
  return { terminals, processes, changed, open, read };
}

describe("terminal sessions", () => {
  it("numbers terminals per worktree and reuses the lowest free number", async () => {
    const { terminals, open, changed } = sessions();

    const first = await open(main);
    await open(main);
    await open(topic);
    await terminals.closeTerminal({ ...main, id: first.id });
    const reopened = await open(main);

    expect(terminals.list(main).terminals.map(({ number }) => number)).toEqual([
      2, 1,
    ]);
    expect(terminals.list(topic).terminals.map(({ number }) => number)).toEqual(
      [1],
    );
    expect(reopened.number).toBe(1);
    expect(changed).toHaveLength(5);
  });

  it("keeps a terminal when the close names another worktree", async () => {
    const { terminals, open, processes } = sessions();
    const terminal = await open(main);

    await terminals.closeTerminal({ ...topic, id: terminal.id });

    expect(terminals.list(main).terminals).toEqual([terminal]);
    expect(processes[0]?.killed).toBe(false);
  });

  it("keeps a terminal that runs a command until the close names that command", async () => {
    const { terminals, open, processes } = sessions();
    const { id } = await open(main);
    processes[0]?.runs("vim");

    await expect(terminals.closeTerminal({ ...main, id })).rejects.toEqual({
      _tag: "TerminalBusy",
      command: "vim",
    });
    await expect(
      terminals.closeTerminal({ ...main, id, stop: "sleep" }),
    ).rejects.toMatchObject({ command: "vim" });
    expect(processes[0]?.killed).toBe(false);

    await terminals.closeTerminal({ ...main, id, stop: "vim" });
    expect(processes[0]?.killed).toBe(true);
  });

  it("lists the folder a terminal has moved to", async () => {
    const { terminals, open, processes } = sessions();
    const { id } = await open(main);

    processes[0]?.moves("/repo/src");
    terminals.write(id, "cd src\r");
    processes[0]?.emit("src $ ");

    await vi.waitFor(() =>
      expect(terminals.list(main).terminals).toMatchObject([
        { folder: "/repo/src" },
      ]),
    );
  });

  it("resumes output from the last offset the client rendered", async () => {
    const { open, processes, read } = sessions();
    const { id } = await open(main);

    processes[0]?.emit("one\r\n");
    const [first] = await read(id, 0, 1);
    processes[0]?.emit("two\r\n");
    const [resumed] = await read(
      id,
      first?._tag === "Output" ? first.end : 0,
      1,
    );

    expect(first).toMatchObject({ _tag: "Output", data: "one\r\n", end: 5 });
    expect(resumed).toMatchObject({
      _tag: "Output",
      data: "two\r\n",
      end: 10,
    });
  });

  it("marks only the output an earlier client already received as replayed", async () => {
    const { open, processes, read } = sessions();
    const { id } = await open(main);

    processes[0]?.emit("one\r\n");
    const first = await read(id, 0, 1);
    processes[0]?.emit("two\r\n");
    const reattached = await read(id, 0, 2);

    expect(first).toMatchObject([{ data: "one\r\n", replayed: false }]);
    expect(reattached).toMatchObject([
      { data: "one\r\n", end: 5, replayed: true },
      { data: "two\r\n", end: 10, replayed: false },
    ]);
  });

  it("splits a large backlog into bounded frames", async () => {
    const { open, processes, read } = sessions();
    const { id } = await open(main);

    processes[0]?.emit("x".repeat(150_000));
    const frames = await read(id, 0, 3);

    expect(
      frames.map((frame) => (frame._tag === "Output" ? frame.end : 0)),
    ).toEqual([65_536, 131_072, 150_000]);
  });

  it("ends the stream and drops the terminal when the shell exits", async () => {
    const { terminals, open, processes } = sessions();
    const { id } = await open(main);
    const seen: TerminalOutput[] = [];

    processes[0]?.emit("bye\r\n");
    for await (const output of terminals.attach(
      id,
      0,
      new AbortController().signal,
    )) {
      seen.push(output);
      if (output._tag === "Output") processes[0]?.exit();
    }

    expect(seen).toMatchObject([
      { _tag: "Output", data: "bye\r\n", end: 5 },
      { _tag: "Exited" },
    ]);
    expect(terminals.list(main).terminals).toEqual([]);
  });

  it("forwards input and size to the shell and kills it on close", async () => {
    const { terminals, open, processes } = sessions();
    const { id } = await open(main);

    terminals.write(id, "ls\r");
    terminals.resize(id, 120, 40);
    await terminals.closeTerminal({ ...main, id });
    terminals.write(id, "ignored");

    expect(processes[0]).toMatchObject({
      writes: ["ls\r"],
      sizes: [[120, 40]],
      killed: true,
    });
  });
});

describe("terminal history", () => {
  it("drops whole old lines and resets a client that fell behind", () => {
    const history = terminalHistory(10, 10);

    history.append("first\nsecond\nthird");

    expect(history.read(0)).toMatchObject({
      _tag: "Reset",
      data: "third",
      end: 18,
    });
    expect(history.read(13)).toMatchObject({
      _tag: "Output",
      data: "third",
      end: 18,
    });
  });

  it("caps live frames and resets a client that fell behind to the end", () => {
    const history = terminalHistory(10, 4);

    history.append("ab\n");
    history.append("cd\nef");
    history.append("ghijk");

    expect(history.read(0)).toMatchObject({
      _tag: "Reset",
      data: "efghijk",
      end: 13,
    });
    expect(history.read(6)).toMatchObject({
      _tag: "Output",
      data: "efgh",
      end: 10,
    });
    expect(history.read(10)).toMatchObject({
      _tag: "Output",
      data: "ijk",
      end: 13,
    });
  });
});
