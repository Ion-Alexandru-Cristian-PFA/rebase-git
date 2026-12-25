import { describe, expect, it } from "vite-plus/test";
import { handEdit } from "#web/features/working-changes/conflicts/use-conflict-edits.ts";

describe("editing conflict lines by hand", () => {
  it.each([
    {
      name: "sends only the changed lines and keeps CRLF",
      before: "a\r\nb\r\nc\r\n",
      typed: "a\nB\nB2\nc\n",
      edit: { line: 11, count: 1, text: "B\r\nB2\r\n" },
      undo: { line: 11, count: 2, text: "b\r\n" },
    },
    {
      name: "keeps the next line apart when the last newline was deleted",
      before: "a\nb\n",
      typed: "a\nc",
      edit: { line: 11, count: 1, text: "c\n" },
      undo: { line: 11, count: 1, text: "b\n" },
    },
    {
      name: "adds lines after a file's unterminated last line",
      before: "a\nb",
      typed: "a\nb\nc",
      edit: { line: 11, count: 1, text: "b\nc" },
      undo: { line: 11, count: 2, text: "b" },
    },
    {
      name: "deletes everything",
      before: "a\nb\n",
      typed: "",
      edit: { line: 10, count: 2, text: "" },
      undo: { line: 10, count: 0, text: "a\nb\n" },
    },
  ])("$name", ({ before, typed, edit, undo }) => {
    expect(handEdit({ line: 10, text: before }, typed)).toMatchObject({
      edit,
      undo,
    });
  });

  it("changes nothing when the text is the same", () => {
    expect(handEdit({ line: 10, text: "a\r\nb\r\n" }, "a\nb\n")).toBeNull();
  });
});
