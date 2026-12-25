import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type ConflictSides,
  type EditConflict,
  RepositoryConflictsApi,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import { conflictDocument, repositoryId } from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { ConflictMerge } from "#web/features/working-changes/conflicts/conflict-merge.tsx";
import { useConflicts } from "#web/features/working-changes/conflicts/use-conflicts.ts";

const path = "src/steps.ts";
const sides: ConflictSides = {
  base: null,
  current: { _tag: "Branch", name: "main", replayed: 0 },
  incoming: { _tag: "Branch", name: "topic", replayed: 0 },
};
const content = Array.from({ length: 12 }, (_, index) => [
  `export function step${index}() {`,
  "<<<<<<< HEAD",
  `  return ${index} * 2;`,
  "=======",
  `  return ${index} * 3;`,
  ">>>>>>> topic",
  "}",
  "",
])
  .flat()
  .join("\n");

function applyEdit(
  text: string,
  { line, count, text: inserted }: EditConflict,
) {
  const lines = text.split(/(?<=\n)/);
  lines.splice(line - 1, count, inserted);
  return lines.join("");
}

function excerpted(text: string, revision?: string) {
  const middle = text.split(/(?<=\n)/).indexOf("export function step6() {\n");
  return conflictDocument(
    path,
    text,
    revision,
    text.includes(">>>>>>>") ? [1, middle + 1] : [1],
  );
}

const scope = { repositoryId, worktreePath: "/repo" };
const conflicted = [path];

function QueriedMerge() {
  const conflicts = useConflicts(
    scope,
    conflicted,
    path,
    () => {},
    true,
    () => true,
  );
  if (conflicts.document === undefined) return null;
  return (
    <ConflictMerge
      conflicts={conflicts}
      input={{ ...scope, path }}
      document={conflicts.document}
      writable
      fileMenu={() => []}
    />
  );
}

function TwoFiles({ paths }: { readonly paths: readonly string[] }) {
  const [shown, setShown] = useState(paths[0] ?? "");
  const conflicts = useConflicts(
    scope,
    paths,
    shown,
    setShown,
    true,
    () => true,
  );
  const { document } = conflicts;
  if (document === undefined) return null;
  return (
    <ConflictMerge
      key={document.file.path}
      conflicts={conflicts}
      input={{ ...scope, path: document.file.path }}
      document={document}
      writable
      fileMenu={() => []}
    />
  );
}

async function fixture({
  waitForSave = async () => {},
  stale = false,
}: {
  readonly waitForSave?: () => Promise<void>;
  readonly stale?: boolean;
} = {}) {
  const edits: EditConflict[] = [];
  const { queryClient, publish } = testChanges();
  let saved = content;
  let revision: string | undefined;
  let documentReads = 0;
  const requests = fakeRequests(
    respond(RepositoryConflictsApi.list, () => ({
      sides,
      files: [excerpted(saved, revision).file],
      renames: [],
      resolved: [],
    })),
    respond(RepositoryConflictsApi.document, () => {
      documentReads += 1;
      return excerpted(saved, revision);
    }),
    respond(RepositoryConflictsApi.edit, async (command) => {
      edits.push(command);
      if (stale)
        throw rejected({
          _tag: "ConflictFailed",
          reason: "Stale",
          detail: "The conflict changed on disk.",
        });
      await waitForSave();
      saved = applyEdit(saved, command);
      revision = `saved-${edits.length}`;
      return excerpted(saved, revision);
    }),
  );
  await render(
    <div
      className="dark text-foreground"
      data-diff-pane
      style={{ width: 700, height: 500 }}
    >
      <QueriedMerge />
    </div>,
    { environment: { requests }, queryClient },
  );
  const file = page.getByRole("region", { name: "Working file" });
  await expect
    .element(file.getByRole("button", { name: "Keep both" }).first())
    .toBeVisible();
  return {
    editOutside: (text: string) => {
      saved = text;
      revision = "outside";
      publish([repositoryId], "Index");
    },
    edits,
    file,
    saved: () => saved,
    documentReads: () => documentReads,
  };
}

const editFrom = (line: string) =>
  page.getByRole("button", {
    name: new RegExp(`^Edit (from line ${line}$|lines ${line}–)`),
  });

const focusReaches = (resolved: number) =>
  expect
    .poll(
      () => document.activeElement?.shadowRoot?.activeElement?.ariaLabel ?? "",
    )
    .toBe(`Keep main, line ${2 + 4 * resolved}`);

it("jumps between conflict blocks across excerpts with the toolbar and the keyboard", async () => {
  const { file } = await fixture();
  const scrolled = () => file.element().scrollTop;
  const secondExcerpt = () =>
    editFrom("49").element().getBoundingClientRect().top -
    file.element().getBoundingClientRect().top;

  for (let block = 0; block < 8; block++)
    await page.getByRole("button", { name: "Next conflict" }).click();
  await expect.poll(secondExcerpt).toBeLessThan(0);
  const eighth = scrolled();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");

  await expect.poll(scrolled).toBeLessThan(eighth);
});

it("says which conflict is active, marks it and moves the keyboard to it", async () => {
  const { file } = await fixture();
  const position = (text: string) => page.getByText(text, { exact: true });
  const active = () =>
    [...file.element().querySelectorAll("diffs-container")].flatMap(
      (container) => [
        ...(container.shadowRoot?.querySelectorAll(
          '[data-active-block][data-merge-conflict="current"], [data-active-block][data-merge-conflict="marker-start"]',
        ) ?? []),
      ],
    ).length;
  await expect.element(position("Conflict 1 of 12, line 2")).toBeVisible();

  await page.getByRole("button", { name: "Next conflict" }).click();
  await expect.element(position("Conflict 2 of 12, line 10")).toBeVisible();
  await expect.element(page.getByText("0 of 12 resolved")).toBeVisible();
  await expect.poll(active).toBeGreaterThan(0);

  for (let block = 0; block < 9; block++)
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");

  await expect.element(position("Conflict 11 of 12, line 82")).toBeVisible();
  await expect
    .poll(() => document.activeElement?.shadowRoot?.activeElement?.ariaLabel)
    .toBe("Keep main, line 82");
});

it("leaves no choice under the pointer after one and goes on to the conflict that follows", async () => {
  const { edits, file } = await fixture();
  const choice = file.getByRole("button", {
    name: "Keep topic, line 2",
    exact: true,
  });
  const button = choice.element().getBoundingClientRect();
  const pane = file.element().getBoundingClientRect();
  await choice.click();
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();

  await file.click({
    position: {
      x: button.x + button.width / 2 - pane.x,
      y: button.y + button.height / 2 - pane.y,
    },
  });
  await userEvent.keyboard("{Enter}{Alt>}{ArrowDown}{/Alt}");

  await expect
    .element(page.getByText("Conflict 1 of 11, line 6", { exact: true }))
    .toBeVisible();
  await expect
    .poll(() => document.activeElement?.shadowRoot?.activeElement?.ariaLabel)
    .toBe("Keep main, line 6");
  expect(edits).toHaveLength(1);
});

it("saves a conflict written by hand and undoes it", async () => {
  const { edits, saved } = await fixture();
  await page.getByRole("button", { name: /^Edit lines 1–/ }).click();
  const field = page.getByRole("textbox", { name: "Conflict text" });
  await expect.element(field).toHaveFocus();
  await expect
    .element(page.getByRole("button", { name: "Mark resolved" }))
    .toBeDisabled();
  const mixed = content
    .split("export function step6")[0]
    ?.replace(
      /<<<<<<< HEAD\n {2}return 0 \* 2;\n=======\n {2}return 0 \* 3;\n>>>>>>> topic\n/,
      "  return 0 * 6;\n",
    );

  await field.fill(mixed ?? "");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  await expect.element(field).not.toBeInTheDocument();
  expect(edits).toEqual([
    expect.objectContaining({ line: 2, count: 5, text: "  return 0 * 6;\n" }),
  ]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(saved).toBe(content);
});

it("takes no other choice while a conflict is edited by hand", async () => {
  const { file } = await fixture();
  await editFrom("49").click();
  const keep = file.getByRole("button", {
    name: "Keep topic, line 2",
    exact: true,
  });

  await expect.element(keep).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(keep).toBeEnabled();
});

it("locks the typed text while it is being saved", async () => {
  const saving = Promise.withResolvers<void>();
  await fixture({ waitForSave: () => saving.promise });
  await page.getByRole("button", { name: /^Edit lines 1–/ }).click();
  const field = page.getByRole("textbox", { name: "Conflict text" });
  await field.fill("mine\n");

  await page.getByRole("button", { name: "Save" }).click();

  await expect.element(field).toHaveAttribute("readonly");
  saving.resolve();
  await expect.element(field).not.toBeInTheDocument();
});

it("keeps the typed text but doesn't save it over lines that changed outside the app", async () => {
  const { edits, editOutside, saved } = await fixture();
  await page.getByRole("button", { name: /^Edit lines 1–/ }).click();
  const field = page.getByRole("textbox", { name: "Conflict text" });
  await field.fill("my own text\n");

  editOutside(saved().replace("step0", "renamed"));

  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("These lines changed.");
  await expect
    .element(page.getByRole("button", { name: "Save" }))
    .toBeDisabled();
  await expect.element(field).toHaveValue("my own text\n");
  expect(edits).toEqual([]);

  await field.click();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(page.getByRole("button", { name: "Cancel" }))
    .toHaveFocus();
});

it("makes one choice for one press of Enter, however long it is held", async () => {
  const { edits, file } = await fixture();
  const keep = file.getByRole("button", { name: "Keep topic" }).first();
  const press = (repeat: boolean) =>
    keep.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        repeat,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );

  expect(press(false)).toBe(true);
  expect(press(true)).toBe(false);
  expect(edits).toEqual([]);
});

it("marks the lines of the side it kept until the choice is undone", async () => {
  const { file } = await fixture();
  const kept = () =>
    [...file.element().querySelectorAll("diffs-container")].flatMap(
      (container) =>
        [
          ...(container.shadowRoot?.querySelectorAll<HTMLElement>(
            "[data-kept]",
          ) ?? []),
        ].map((row) => row.dataset.kept),
    );
  await file
    .getByRole("button", { name: "Keep both, line 10", exact: true })
    .click();
  await expect.poll(kept).toEqual(["current", "incoming"]);
  await file
    .getByRole("button", { name: "Keep topic, line 2", exact: true })
    .click();
  await expect.poll(kept).toEqual(["incoming", "current", "incoming"]);

  await page.getByRole("button", { name: /^Undo line/ }).click();

  await expect.poll(kept).toEqual(["current", "incoming"]);
});

it("goes on to the next conflicted file after the last conflict and back", async () => {
  const other = "src/zoom.ts";
  const documents = [path, other].map((name) =>
    conflictDocument(name, `${content.split("\n").slice(0, 16).join("\n")}\n`),
  );
  const requests = fakeRequests(
    respond(RepositoryConflictsApi.list, () => ({
      sides,
      files: documents.map(({ file }) => file),
      renames: [],
      resolved: [],
    })),
    respond(RepositoryConflictsApi.document, (input) => {
      const found = documents.find(({ file }) => file.path === input.path);
      if (found === undefined) throw new Error(`No conflict for ${input.path}`);
      return found;
    }),
  );
  await render(<TwoFiles paths={[path, other]} />, {
    environment: { requests },
  });
  const position = (text: string) => page.getByText(text, { exact: true });
  const next = page.getByRole("button", { name: "Next conflict" });
  const previous = page.getByRole("button", { name: "Previous conflict" });
  await expect.element(position("Conflict 1 of 2, line 2")).toBeVisible();
  await expect.element(previous).toBeDisabled();

  await next.click();
  await next.click();
  await expect.element(page.getByText("zoom.ts")).toBeVisible();
  await expect.element(position("Conflict 1 of 2, line 2")).toBeVisible();
  await expect.element(next).toHaveFocus();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");

  await expect.element(page.getByText("steps.ts")).toBeVisible();
  await expect.element(position("Conflict 2 of 2, line 10")).toBeVisible();
  await expect
    .poll(() => document.activeElement?.shadowRoot?.activeElement?.ariaLabel)
    .toBe("Keep main, line 10");
});

it("undoes the last choice by writing the conflict block back", async () => {
  const { edits, file, saved } = await fixture();
  await expect.element(page.getByText("0 of 12 resolved")).toBeVisible();

  await file.getByRole("button", { name: "Keep topic" }).first().click();
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();

  await expect.poll(() => edits.length).toBe(2);
  expect(edits.map(({ line, count }) => ({ line, count }))).toEqual([
    { line: 2, count: 5 },
    { line: 2, count: 1 },
  ]);
  expect(saved()).toBe(content);
  await expect.element(page.getByText("0 of 12 resolved")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Undo" }))
    .not.toBeInTheDocument();
});

it("offers no undo for a choice once the file changed outside the app", async () => {
  const { edits, file, saved, editOutside } = await fixture();
  const incoming = file.getByRole("button", { name: "Keep topic" });
  const undo = page.getByRole("button", { name: "Undo" });
  await incoming.first().click();
  await expect.element(undo).toBeEnabled();

  editOutside(`added outside\n${saved()}`);

  await expect.element(undo).not.toBeInTheDocument();
  await incoming.first().click();
  await expect.element(page.getByText("2 of 12 resolved")).toBeVisible();
  await undo.click();
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  await expect.element(undo).not.toBeInTheDocument();
  expect(edits).toHaveLength(3);
});

it("keeps remaining choices on the saved revision while an edit is pending", async () => {
  let complete: () => void = () => {};
  const saving = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const { edits, file } = await fixture({ waitForSave: () => saving });
  const incoming = file.getByRole("button", { name: "Keep topic" });

  await incoming.first().click();
  await expect.poll(() => edits.length).toBe(1);
  expect(incoming.all()).toHaveLength(12);

  complete();
  await expect.poll(() => incoming.all().length).toBe(11);
  await incoming.first().click();
  await expect.poll(() => edits.length).toBe(2);
  expect(edits[1]?.revision).toBe("saved-1");
});

it("keeps the unchanged excerpt mounted when a conflict in another one is resolved", async () => {
  const { edits, file } = await fixture();
  await expect.element(editFrom("49")).toBeInTheDocument();
  const second = file.element().querySelectorAll("diffs-container")[1];

  await file.getByRole("button", { name: "Keep topic" }).first().click();

  await expect.element(editFrom("45")).toBeInTheDocument();
  expect(second?.isConnected).toBe(true);
  await file.getByRole("button", { name: "Keep topic" }).nth(5).click();
  await expect.poll(() => edits.length).toBe(2);
  expect(edits[1]).toMatchObject({ line: 46, revision: "saved-1" });
});

it("reads the document again when an edit finds the file changed on disk", async () => {
  const { edits, file, documentReads } = await fixture({ stale: true });

  await file.getByRole("button", { name: "Keep topic" }).first().click();

  await expect.poll(() => edits.length).toBe(1);
  await expect.poll(documentReads).toBe(2);
  await expect
    .element(page.getByText("The file changed on disk."))
    .toBeVisible();
});

it("shows the text saved outside the app once no conflict block is left", async () => {
  const { file, editOutside } = await fixture();

  editOutside("export const steps = [];\n");

  await expect.element(page.getByText("12 of 12 resolved")).toBeVisible();
  await expect.element(file.getByText("export const steps")).toBeVisible();
});

it("undoes with the keyboard right after a choice", async () => {
  const { file, saved } = await fixture();
  await file.getByRole("button", { name: "Keep topic" }).first().click();
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();

  await userEvent.keyboard("{Control>}z{/Control}");

  await expect.element(page.getByText("0 of 12 resolved")).toBeVisible();
  expect(saved()).toBe(content);
});

it("returns to the conflict an undo brings back", async () => {
  await fixture();
  await userEvent.keyboard("1");
  await focusReaches(1);
  await userEvent.keyboard("2");
  await focusReaches(2);

  await userEvent.keyboard("{Control>}z{/Control}");

  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  await focusReaches(1);
});

it("keeps either side or both with 1, 2 and 3 and moves on to the next conflict", async () => {
  const { edits } = await fixture();

  await userEvent.keyboard("1");
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  await focusReaches(1);
  await userEvent.keyboard("2");
  await expect.element(page.getByText("2 of 12 resolved")).toBeVisible();
  await focusReaches(2);
  await userEvent.keyboard("3");
  await expect.element(page.getByText("3 of 12 resolved")).toBeVisible();

  expect(edits.map(({ text }) => text)).toEqual([
    "  return 0 * 2;\n",
    "  return 1 * 3;\n",
    "  return 2 * 2;\n  return 2 * 3;\n",
  ]);
});

it("moves on to the next conflict after Enter on a choice reached with Tab", async () => {
  const { edits } = await fixture();
  await userEvent.keyboard("1");
  await focusReaches(1);

  await userEvent.keyboard("{Tab}{Enter}");

  await focusReaches(2);
  expect(edits.at(-1)?.text).toBe("  return 1 * 3;\n");
});

it("shows a scrolled away conflict again before Enter resolves it", async () => {
  const { edits, file } = await fixture();
  const choice = file.getByRole("button", { name: "Keep main" }).first();
  (choice.element() as HTMLElement).focus();
  file.element().scrollTo({ top: 200 });
  await expect.element(choice).not.toBeInViewport();

  await userEvent.keyboard("{Enter}");
  await expect.element(choice).toBeInViewport();
  expect(edits).toEqual([]);

  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
});

it("finds the conflict markers when they are what is searched for", async () => {
  await fixture();
  await userEvent.keyboard("{Control>}f{/Control}");
  const field = page.getByRole("textbox", { name: "Find in conflicts" });

  await field.fill("=======");
  await expect
    .poll(() =>
      [...(CSS.highlights.get("diff-find-current")?.values() ?? [])].map(
        String,
      ),
    )
    .toEqual(["======="]);
});

it("keeps a side of the conflict that Find went to, once per key press", async () => {
  const { edits } = await fixture();

  await userEvent.keyboard("{Control>}f{/Control}");
  await page.getByRole("textbox", { name: "Find in conflicts" }).fill("9 * 3");
  await expect
    .element(page.getByText(/^Conflict 10 of 12/))
    .toBeInTheDocument();
  await userEvent.keyboard("{Escape}{2>3/}");

  await expect.element(page.getByText("1 of 12 resolved")).toBeVisible();
  expect(edits.map(({ text }) => text)).toEqual(["  return 9 * 3;\n"]);
});

it("shows the whole file in the same place after the last conflict", async () => {
  const { file } = await fixture();

  for (let resolved = 1; resolved <= 12; resolved++) {
    await userEvent.keyboard("1");
    await expect
      .element(page.getByText(`${resolved} of 12 resolved`))
      .toBeVisible();
    if (resolved < 12) await focusReaches(resolved);
  }

  await expect
    .element(page.getByRole("button", { name: "Mark resolved" }))
    .toHaveFocus();
  await expect.element(file.getByText("return 11 * 2")).toBeInViewport();
  await userEvent.keyboard("{Control>}f{/Control}");
  await page.getByRole("textbox", { name: "Find in file" }).fill("step0(");
  await expect.element(file.getByText("step0")).toBeInViewport();
});

it("finds text in the conflicted file and steps through the matches", async () => {
  const { file } = await fixture();
  await file.getByRole("button", { name: "Keep both" }).first().click();
  await userEvent.keyboard("{Control>}f{/Control}");
  await page.getByRole("textbox", { name: "Find in conflicts" }).fill("step11");

  await expect.element(page.getByText("1/1", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      [...(CSS.highlights.get("diff-find-current")?.values() ?? [])].map(
        String,
      ),
    )
    .toEqual(["step11"]);
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => CSS.highlights.has("diff-find-current")).toBe(false);
});

it("mounts only the excerpts near the viewport while scrolling", async () => {
  const excerptCount = 30;
  const excerpts = Array.from({ length: excerptCount }, (_, index) => ({
    line: index * 100 + 1,
    text: [
      `export function block${index}() {`,
      "<<<<<<< HEAD",
      `  return ${index} * 2;`,
      "=======",
      `  return ${index} * 3;`,
      ">>>>>>> topic",
      "}",
      "",
    ].join("\n"),
  }));
  const input = { repositoryId, worktreePath: "/repo", path };
  const document = {
    ...conflictDocument(
      path,
      excerpts.map((excerpt) => excerpt.text).join("\n"),
    ),
    excerpts,
  };
  const requests = fakeRequests(
    respond(RepositoryConflictsApi.document, () => document),
  );
  await render(
    <div className="dark text-foreground" style={{ width: 700, height: 420 }}>
      <ConflictMerge
        conflicts={{
          progress: {
            of: () => undefined,
            draft: () => undefined,
            lost: [],
            setDraft: () => {},
            record: () => {},
          },
          showNext: () => {},
          beside: () => undefined,
          visit: () => {},
          arrive: () => undefined,
          sides,
        }}
        input={input}
        document={document}
        writable
        fileMenu={() => []}
      />
    </div>,
    { environment: { requests } },
  );
  const file = page.getByRole("region", { name: "Working file" });
  await expect
    .element(file.getByRole("button", { name: "Keep both" }).first())
    .toBeVisible();
  expect(
    file.element().querySelectorAll("diffs-container").length,
  ).toBeLessThan(excerptCount);
  await expect
    .element(editFrom(((excerptCount - 1) * 100 + 1).toLocaleString()))
    .not.toBeInTheDocument();

  const scroller = file.element();
  scroller.scrollTop = scroller.scrollHeight;
  scroller.dispatchEvent(new Event("scroll"));
  await expect
    .element(editFrom(((excerptCount - 1) * 100 + 1).toLocaleString()))
    .toBeVisible();
  await expect.element(editFrom("1")).not.toBeInTheDocument();
});
