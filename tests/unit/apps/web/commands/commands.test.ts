import { describe, expect, it } from "vite-plus/test";
import {
  type Command,
  matchingCommands,
  meantCommand,
} from "#web/features/commands/commands.ts";

describe("the command Enter runs", () => {
  it("is the one named by the typed text, not one that is only related to it", () => {
    const commands = [
      command({
        label: "Undo commit",
        also: "uncommit",
        related: "reset",
        typedWords: 2,
      }),
    ];

    expect(meantCommand(commands, ">uncom")).toBe(-1);
    expect(meantCommand(commands, ">undo")).toBe(-1);
    expect(meantCommand(commands, ">uncommit")).toBe(0);
    expect(meantCommand(commands, ">undo commit")).toBe(0);
    expect(matchingCommands(commands, ">reset")).toHaveLength(1);
    expect(meantCommand(commands, ">reset")).toBe(-1);
  });

  it("is chosen by hand when the typed text could mean several", () => {
    const commands = [
      command({ label: "Stash" }),
      command({ label: "Stash staged" }),
    ];

    expect(meantCommand(commands, ">sta")).toBe(-1);
    expect(meantCommand(commands, ">stash")).toBe(0);
    expect(meantCommand(commands, ">stash s")).toBe(1);
  });

  it("is none until something is typed", () => {
    const commands = [
      command({ label: "Commit" }),
      command({ label: "Abort rebase…", group: "operation" }),
    ];

    expect(meantCommand(commands, ">")).toBe(-1);
    expect(meantCommand(commands, ">abort")).toBe(1);
  });
});

function command(listed: Partial<Command> & Pick<Command, "label">): Command {
  return {
    id: listed.label,
    group: "commit",
    enabled: true,
    run: () => {},
    ...listed,
  };
}
