import { describe, expect, it } from "vite-plus/test";
import { maximumMessage } from "#contracts/repository-operations/repository-operations.contract.ts";
import { historyCommit } from "#tests-support/history.ts";
import {
  changedRows,
  foldsFromAbove,
  keepEditedMessages,
  messageOwner,
  messageSources,
  moveRows,
  type PlanRow,
  planMessage,
  planProblem,
  planRows,
  planSteps,
  rangeFoldTarget,
  setAction,
} from "#web/features/rebase/rebase-plan.ts";

const oid = (name: string) => name.padEnd(40, "0");
const commit = (name: string, parents: readonly string[], subject = name) =>
  historyCommit(oid(name), parents.map(oid), 0, subject);
const shape = (rows: readonly PlanRow[]) =>
  rows.map((row) => `${row.action} ${row.subject}`);

describe("rebase plan", () => {
  it("lists commits newest first and places fixup! and squash! commits above their targets", () => {
    const rows = planRows([
      commit("b", ["a"], "fixup! Add engine"),
      commit("d", ["c"], "squash! Add engine"),
      commit("a", ["0"], "Add engine"),
      commit("c", ["b"], "Add tests"),
    ]);
    expect(shape(rows)).toEqual([
      "pick Add tests",
      "squash squash! Add engine",
      "fixup fixup! Add engine",
      "pick Add engine",
    ]);
  });

  it("places a fixup above the commit with its exact subject and leaves an ambiguous one alone", () => {
    const rows = planRows([
      commit("e", ["d"], "fixup! Cache k"),
      commit("d", ["c"], "fixup! fixup! Cache keys"),
      commit("c", ["b"], "Add tests"),
      commit("b", ["a"], "Cache keys"),
      commit("a", ["0"], "Cache keys for tests"),
    ]);
    expect(shape(rows)).toEqual([
      "pick fixup! Cache k",
      "pick Add tests",
      "fixup fixup! fixup! Cache keys",
      "pick Cache keys",
      "pick Cache keys for tests",
    ]);
  });

  it("leaves a fixup alone when two commits have its exact subject", () => {
    const rows = planRows([
      commit("c", ["b"], "fixup! Fix tests"),
      commit("b", ["a"], "Fix tests"),
      commit("a", ["0"], "Fix tests"),
    ]);
    expect(shape(rows)).toEqual([
      "pick fixup! Fix tests",
      "pick Fix tests",
      "pick Fix tests",
    ]);
  });

  it("keeps merges as fixed dropped rows that are never sent to the server", () => {
    const rows = planRows([
      commit("m", ["a", "s"], "Merge side"),
      commit("s", ["0"], "Side"),
      commit("a", ["0"], "Main"),
    ]);
    expect(rows[0]).toMatchObject({ action: "drop", merge: true });
    expect(setAction(rows, at(0), "pick")).toBe(rows);
    expect(moveRows(rows, at(0), 1)).toBe(rows);
    expect(planSteps(rows, {}).map((step) => step.commit)).not.toContain(
      oid("m"),
    );
  });

  it("folds squash and fixup into the next older kept commit and sends one message per group, oldest first", () => {
    let rows = planRows([
      commit("c", ["b"], "wip"),
      commit("b", ["a"], "typo"),
      commit("a", ["0"], "Add engine"),
    ]);
    rows = setAction(setAction(rows, at(0), "squash"), at(1), "fixup");
    expect(messageOwner(rows, 0)).toBe(2);
    expect(messageSources(rows).get(2)).toEqual([oid("a"), oid("c")]);
    expect(planSteps(rows, { [oid("a")]: "Add engine\n\nWith rules" })).toEqual(
      [
        {
          commit: oid("a"),
          action: "pick",
          message: "Add engine\n\nWith rules",
        },
        { commit: oid("b"), action: "fixup", message: null },
        { commit: oid("c"), action: "squash", message: null },
      ],
    );
  });

  it("changes and moves a range of commits as one block", () => {
    const rows = planRows([
      commit("d", ["c"], "Fourth"),
      commit("c", ["b"], "Third"),
      commit("b", ["a"], "Second"),
      commit("a", ["0"], "First"),
    ]);
    const range = { first: 0, last: 1 };
    expect(shape(setAction(rows, range, "fixup"))).toEqual([
      "fixup Fourth",
      "fixup Third",
      "pick Second",
      "pick First",
    ]);
    expect(shape(moveRows(rows, range, 1))).toEqual([
      "pick Second",
      "pick Fourth",
      "pick Third",
      "pick First",
    ]);
    expect(moveRows(rows, range, 3)).toBe(rows);
  });

  it("adds the message of a commit squashed in after its target was edited", () => {
    const [first, second, third] = [oid("a"), oid("b"), oid("c")];
    const originals = new Map([
      [first, "First\n"],
      [second, "Second\n"],
      [third, "Third\n"],
    ]);
    const edits = {
      [first]: { text: "Reworded", covers: [first, second] },
      [third]: { text: "Third, reworded", covers: [third] },
    };
    expect(planMessage([first, second, third], edits, originals)).toBe(
      "Reworded\n\nThird, reworded",
    );
    expect(planMessage([first, second], edits, originals)).toBe("Reworded");
    expect(planMessage([second, third], {}, originals)).toBe("Second\n\nThird");
  });

  it("keeps an edited message when the last squash into its commit becomes a fixup", () => {
    const rows = planRows([
      commit("b", ["a"], "Second"),
      commit("a", ["0"], "First"),
    ]);
    const squashed = setAction(rows, { first: 0, last: 0 }, "squash");
    const fixedUp = setAction(squashed, { first: 0, last: 0 }, "fixup");
    const edits = {
      [oid("a")]: { text: "Reworded", covers: [oid("a"), oid("b")] },
    };

    expect(shape(keepEditedMessages(squashed, fixedUp, edits))).toEqual([
      "fixup Second",
      "reword First",
    ]);
    expect(shape(keepEditedMessages(squashed, fixedUp, {}))).toEqual([
      "fixup Second",
      "pick First",
    ]);
  });

  it("keeps an emptied subject empty when another commit is squashed in", () => {
    const [first, second] = [oid("a"), oid("b")];
    const edits = { [first]: { text: "\n\nWhy", covers: [first] } };

    expect(
      planMessage([first, second], edits, new Map([[second, "Second\n"]])),
    ).toBe("\n\nWhy\n\nSecond");
  });

  it("adds a commit already covered by a squashed-in edit only once", () => {
    const [first, second, third] = [oid("a"), oid("b"), oid("c")];
    const originals = new Map([
      [first, "First\n"],
      [third, "Third\n"],
    ]);
    const edits = {
      [second]: { text: "Second and third", covers: [second, third] },
    };
    for (const sources of [
      [first, second, third],
      [first, third, second],
    ])
      expect(planMessage(sources, edits, originals)).toBe(
        "First\n\nSecond and third",
      );
  });

  it("folds a range into its oldest commit when nothing older can take it", () => {
    const rows = planRows([
      commit("c", ["b"], "Third"),
      commit("b", ["a"], "Second"),
      commit("a", ["0"], "First"),
    ]);
    expect(changedRows(rows, at(2), "fixup")).toBe(0);
    expect(setAction(rows, at(2), "squash")).toBe(rows);
    expect(shape(setAction(rows, { first: 0, last: 2 }, "squash"))).toEqual([
      "squash Third",
      "squash Second",
      "pick First",
    ]);
    expect(shape(setAction(rows, { first: 0, last: 1 }, "fixup"))).toEqual([
      "fixup Third",
      "fixup Second",
      "pick First",
    ]);
    expect(rangeFoldTarget(rows, { first: 0, last: 1 })).toBe(rows[2]);
    expect(rangeFoldTarget(rows, { first: 1, last: 2 })).toBe(rows[2]);
  });

  it("joins a fold to its target across dropped commits", () => {
    let rows = planRows([
      commit("d", ["c"], "Fourth"),
      commit("c", ["b"], "Third"),
      commit("b", ["a"], "Second"),
      commit("a", ["0"], "First"),
    ]);
    rows = setAction(setAction(rows, at(1), "fixup"), at(2), "drop");
    expect(rows.map((_, index) => foldsFromAbove(rows, index))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it("reports a fold with nothing older and a message without a subject", () => {
    const rows = planRows([
      commit("b", ["a"], "Second"),
      commit("a", ["0"], "First"),
    ]);
    const folded = setAction(rows, at(0), "fixup");
    expect(planProblem(setAction(folded, at(1), "drop"), {})).toEqual({
      index: 0,
      text: "Nothing older to fixup into.",
    });
    expect(
      planProblem(setAction(rows, at(0), "reword"), {
        [oid("b")]: "  \n\nWhy",
      }),
    ).toEqual({
      index: 0,
      text: `Enter a subject for ${oid("b").slice(0, 8)}.`,
    });
  });
  it("reports by how much a joined message is too long", () => {
    const rows = setAction(
      planRows([commit("b", ["a"], "Second"), commit("a", ["0"], "First")]),
      at(0),
      "squash",
    );
    expect(
      planProblem(rows, { [oid("a")]: "x".repeat(maximumMessage + 2) }),
    ).toEqual({
      index: 1,
      text: `Shorten the message for ${oid("a").slice(0, 8)} by 2 characters.`,
      tooLong: true,
    });
  });
});

function at(index: number) {
  return { first: index, last: index };
}
