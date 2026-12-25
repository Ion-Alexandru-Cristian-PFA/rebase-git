import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type MutateChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  type ChooseConflict,
  type ChooseRename,
  type ConflictFile,
  type ConflictImages,
  type ConflictList,
  type ConflictSides,
  type EditConflict,
  RepositoryConflictsApi,
  type RestoreConflict,
  type StageConflict,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  changedFile,
  conflictDocument,
  repositoryChanges,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { WorkingChanges } from "#web/features/working-changes/working-changes.tsx";

const current = "c".repeat(40);
const incoming = "d".repeat(40);
const base = "b".repeat(40);
const conflicted = "src/app.ts";
const removed = "src/removed.ts";
const logo = "assets/logo.png";
const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const sides: ConflictSides = {
  base,
  current: { _tag: "Branch", name: "main", replayed: 0 },
  incoming: { _tag: "Branch", name: "topic", replayed: 0 },
};

const marker = [
  `<<<<<<< ${current.slice(0, 8)}`,
  "export const reader = readCurrent;",
  "=======",
  "export const reader = readIncoming;",
  `>>>>>>> ${incoming.slice(0, 8)}`,
];

const app = conflictDocument(
  conflicted,
  ["export const status = 1;", ...marker, ""].join("\n"),
  "app-1",
);
const conflictedFiles: readonly ConflictFile[] = [
  app.file,
  {
    ...app.file,
    path: removed,
    revision: "removed-1",
    kind: "deleted-in-current",
    stages: app.file.stages.filter(({ side }) => side !== "current"),
    openRegions: 0,
    choices: ["incoming", "delete"],
  },
  {
    ...app.file,
    path: logo,
    revision: "logo-1",
    stages: app.file.stages.map((stage) => ({ ...stage, binary: true })),
    openRegions: 0,
  },
];

async function fixture({
  waitForStage = async () => {},
  files = conflictedFiles,
  renames = [],
  stopped = true,
}: {
  readonly waitForStage?: () => Promise<void>;
  readonly files?: readonly ConflictFile[];
  readonly renames?: ConflictList["renames"];
  readonly stopped?: boolean;
} = {}) {
  const { queryClient, publish } = testChanges();
  let tooLarge = false;
  const paths = files.map((file) => file.path);
  const unresolved = new Set(stopped ? paths : []);
  const stages: StageConflict[] = [];
  const choices: ChooseConflict[] = [];
  const mutations: MutateChanges[] = [];
  const edits: EditConflict[] = [];
  let saved = app;
  const markersLeft = () =>
    !edits.some(
      (edit) => edit.path === conflicted && !edit.text.includes("<<<"),
    );
  const conflictRow = (path: string) => changedFile(path, "U");
  const changes = () =>
    repositoryChanges({
      revision: `changes-${unresolved.size}`,
      unstaged: [
        ...[...unresolved].map(conflictRow),
        changedFile("src/other.ts"),
      ],
      staged: [
        ...[...unresolved].map(conflictRow),
        ...files
          .filter((file) => !unresolved.has(file.path))
          .map((file) => changedFile(file.path)),
      ],
    });
  const list = (): ConflictList => ({
    sides,
    files: files
      .filter((file) => unresolved.has(file.path))
      .map((file) => (file.path === conflicted ? saved.file : file)),
    renames: renames.filter(({ from }) => unresolved.has(from)),
    resolved: files
      .filter((file) => !unresolved.has(file.path))
      .map(({ path, revision }) => ({
        path,
        revision: `resolved-${revision}`,
      })),
  });
  const document = (path: string) => {
    if (path !== conflicted)
      throw rejected({
        _tag: "ConflictFailed",
        reason: "Unsupported",
        detail: "Resolve it as a whole file.",
      });
    if (tooLarge)
      throw rejected({
        _tag: "ConflictFailed",
        reason: "TooLarge",
        detail: "Too large to show.",
      });
    return saved;
  };
  const repositoryId = crypto.randomUUID();
  const renameChoices: ChooseRename[] = [];
  const restores: RestoreConflict[] = [];
  const requests = fakeRequests(
    respond(
      RepositoryConflictsApi.images,
      (): ConflictImages => ({
        mime: "image/png",
        sides: [
          { side: "base", content: null },
          { side: "current", content: pixel },
          { side: "incoming", content: pixel },
        ],
      }),
    ),
    respond(RepositoryConflictsApi.chooseRename, (command) => {
      renameChoices.push(command);
      for (const { from, current, incoming } of renames)
        for (const path of [from, current, incoming]) unresolved.delete(path);
      return list();
    }),
    respond(RepositoryConflictsApi.restore, (command) => {
      restores.push(command);
      unresolved.add(command.path);
      publish([repositoryId], "Index");
      return list();
    }),
    respond(RepositoryChangesApi.read, () => changes()),
    respond(RepositoryChangesApi.mutate, (command) => {
      mutations.push(command);
      return {
        changes: changes(),
        diff: null,
        discarded: null,
      };
    }),
    respond(RepositoryConflictsApi.list, () => list()),
    respond(RepositoryConflictsApi.document, ({ path }) => document(path)),
    respond(RepositoryConflictsApi.stage, async (command) => {
      stages.push(command);
      await waitForStage();
      if (command.path === conflicted && !command.allowMarkers && markersLeft())
        throw rejected({
          _tag: "ConflictFailed",
          reason: "Markers",
          detail: "Conflict markers remain.",
        });
      unresolved.delete(command.path);
      return list();
    }),
    respond(RepositoryConflictsApi.edit, (command) => {
      edits.push(command);
      const file = files.find(({ path }) => path === command.path);
      if (file === undefined)
        throw new Error(`No conflict for ${command.path}`);
      saved = {
        file: { ...file, revision: `${file.revision}-saved`, openRegions: 0 },
        excerpts: [],
        whole: false,
      };
      return saved;
    }),
    respond(RepositoryConflictsApi.choose, (command) => {
      choices.push(command);
      if (command.files.some(({ path }) => path === logo))
        throw rejected({
          _tag: "ConflictFailed",
          reason: "Stale",
          detail: "The conflict changed on disk.",
        });
      for (const { path } of command.files) unresolved.delete(path);
      return list();
    }),
  );
  await render(
    <div className="dark text-foreground" style={{ width: 1100, height: 700 }}>
      <WorkingChanges
        target={{
          repositoryId,
          worktreePath: "/repo",
          draftKey: JSON.stringify([crypto.randomUUID(), repositoryId]),
          active: true,
          current: true,
        }}
        writable
      />
    </div>,
    { environment: { requests }, queryClient },
  );
  if (stopped)
    await expect
      .element(page.getByRole("region", { name: "Conflicted files" }))
      .toBeVisible();
  return {
    stop: () => {
      for (const path of paths) unresolved.add(path);
      publish([repositoryId], "Index");
    },
    resolveOutside: (path: string) => {
      unresolved.delete(path);
      publish([repositoryId], "Index");
    },
    stages,
    choices,
    renameChoices,
    restores,
    mutations,
    edits,
    editOutside: (
      revision: string,
      change: { readonly tooLarge?: boolean },
    ) => {
      tooLarge = change.tooLarge ?? false;
      saved = {
        ...app,
        file: {
          ...app.file,
          revision,
          openRegions: tooLarge ? 0 : app.file.openRegions,
        },
      };
      publish([repositoryId], "Index");
    },
  };
}

const row = (path: string) =>
  page.getByRole("button", { name: `Conflict ${path}`, exact: true });

describe("conflicts in the Changes tab", () => {
  it("lists each conflicted file once and keeps them out of bulk staging", async () => {
    const f = await fixture();
    const section = page.getByRole("region", { name: "Conflicted files" });
    await expect.element(section).toMatchTextContent("Conflicted files");
    await expect.element(section).toMatchTextContent("deleted in main");
    await expect.element(section).toMatchTextContent("binary");
    for (const path of [conflicted, removed, logo]) {
      await expect.element(row(path)).toBeVisible();
      await expect
        .element(
          page.getByRole("button", { name: `Unstaged ${path}`, exact: true }),
        )
        .not.toBeInTheDocument();
    }
    await expect
      .element(page.getByRole("button", { name: "Collapse staged" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Commit", exact: true }))
      .toBeDisabled();

    await page
      .getByRole("button", { name: "Collapse unstaged" })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Stage all" }).click();

    await expect.poll(() => f.mutations.length).toBe(1);
    expect(f.mutations[0]).toMatchObject({
      action: "stage",
      selection: { _tag: "All" },
    });
  });

  it("saves the block taken in the working file and marks it resolved with the saved revision", async () => {
    const f = await fixture();
    await expect
      .element(row(conflicted))
      .toHaveAttribute("aria-pressed", "true");
    const file = page.getByRole("region", { name: "Working file" });

    await file.getByRole("button", { name: "Keep topic" }).click();

    await expect
      .poll(() => f.edits.at(-1))
      .toMatchObject({
        path: conflicted,
        revision: "app-1",
        line: 2,
        count: 5,
        text: "export const reader = readIncoming;\n",
      });
    await expect
      .element(file.getByText("export const reader = readIncoming;"))
      .toBeVisible();
    await page
      .getByRole("button", { name: "Mark resolved", exact: true })
      .click();
    await expect.element(row(removed)).toHaveAttribute("aria-pressed", "true");
    expect(f.stages).toEqual([
      expect.objectContaining({
        path: conflicted,
        revision: "app-1-saved",
        allowMarkers: false,
      }),
    ]);
  });

  it("offers no whole-file choice for a file whose edit is unfinished", async () => {
    await fixture();
    const file = page.getByRole("region", { name: "Working file" });
    await file.getByRole("button", { name: "Edit" }).first().click();
    await userEvent.keyboard("draft");

    await row(conflicted).click({ button: "right" });

    await expect
      .element(page.getByRole("menuitem", { name: /^Keep topic/ }))
      .toHaveAttribute("aria-disabled", "true");
  });

  it("drops a whole-file question once its file is being edited", async () => {
    const f = await fixture();
    await row(conflicted).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Keep topic/ }).click();
    const prompt = page.getByRole("alertdialog");
    await expect.element(prompt).toBeVisible();

    page
      .getByRole("region", { name: "Working file" })
      .getByRole("button", { name: "Edit" })
      .first()
      .element()
      .focus();
    await userEvent.keyboard("{Enter}");

    await expect.element(prompt).not.toBeInTheDocument();
    expect(f.choices).toEqual([]);
  });

  it("keeps the undo of a file while another one is viewed", async () => {
    const f = await fixture();
    const undo = page.getByRole("button", { name: /^Undo line/ });
    await page.getByRole("button", { name: "Keep topic" }).click();
    await expect.element(undo).toBeEnabled();

    await row(removed).click();
    await expect.element(page.getByText("No file")).toBeVisible();
    await row(conflicted).click();

    await expect.element(page.getByText("1 of 1 resolved")).toBeVisible();
    await undo.click();
    await expect
      .poll(() => f.edits.at(-1)?.text)
      .toBe(`${marker.join("\n")}\n`);
  });

  it("keeps a side with its key while the file list has the focus", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await expect.element(row(conflicted)).toHaveFocus();
    await expect.element(page.getByText("0 of 1 resolved")).toBeVisible();

    await userEvent.keyboard("2");

    await expect.element(page.getByText("1 of 1 resolved")).toBeVisible();
    expect(f.edits).toHaveLength(1);
  });

  it("keeps no side with a key while another selected file has the focus", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await expect.element(page.getByText("0 of 1 resolved")).toBeVisible();
    await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
    await expect.element(row(conflicted)).not.toHaveFocus();

    await userEvent.keyboard("2");
    expect(f.edits).toEqual([]);

    await userEvent.keyboard("{Control>}{ArrowUp}{/Control}2");
    await expect.element(page.getByText("1 of 1 resolved")).toBeVisible();
  });

  it("closes the menu of several conflicts once one is resolved elsewhere", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await row(removed).click({ modifiers: ["ControlOrMeta"] });
    await row(conflicted).click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: "Keep topic…" }))
      .toBeVisible();

    f.resolveOutside(removed);

    await expect.element(row(removed)).not.toBeInTheDocument();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  });

  it("keeps no side with a key pressed outside the conflict and its file", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await expect.element(page.getByText("0 of 1 resolved")).toBeVisible();
    const collapse = page.getByRole("button", { name: "Collapse unstaged" });
    collapse.element().focus();

    await userEvent.keyboard("2");
    expect(f.edits).toEqual([]);

    page
      .getByRole("region", { name: "Conflict", exact: true })
      .element()
      .focus();
    await userEvent.keyboard("2");
    await expect.element(page.getByText("1 of 1 resolved")).toBeVisible();
    expect(f.edits).toHaveLength(1);
  });

  it("opens the first conflict when an operation stops while another file is viewed", async () => {
    const f = await fixture({ stopped: false });
    const other = page.getByRole("button", {
      name: "Unstaged src/other.ts",
      exact: true,
    });
    await other.click();

    f.stop();

    await expect
      .element(row(conflicted))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("goes on with the next file in the list after resolving one", async () => {
    await fixture();
    await row(removed).click();
    await page.getByRole("button", { name: "Whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep deletion" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete and stage", exact: true })
      .click();

    await expect.element(row(removed)).not.toBeInTheDocument();
    await expect.element(row(logo)).toHaveAttribute("aria-pressed", "true");
  });

  it("stays on a file chosen while another one is being resolved", async () => {
    let complete: () => void = () => {};
    const staging = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const f = await fixture({ waitForStage: () => staging });
    await row(removed).click();
    await page
      .getByRole("button", { name: `Mark ${removed} resolved` })
      .click();
    await expect.poll(() => f.stages.length).toBe(1);

    await row(conflicted).click();
    complete();

    await expect.element(row(removed)).not.toBeInTheDocument();
    await expect
      .element(row(conflicted))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("asks about remaining markers again once the file changed outside the app", async () => {
    const f = await fixture();
    const resolve = page.getByRole("button", {
      name: "Mark resolved…",
      exact: true,
    });
    const anyway = page.getByRole("button", { name: "Mark resolved anyway" });
    await resolve.click();
    await expect.element(anyway).toBeVisible();

    f.editOutside("app-2", {});

    await expect.element(anyway).not.toBeInTheDocument();
    await resolve.click();
    await expect.element(anyway).toBeVisible();
    expect(f.stages.map(({ allowMarkers }) => allowMarkers)).toEqual([
      false,
      false,
    ]);
  });

  it("replaces the open merge once the file is resolved outside but too large to show", async () => {
    const f = await fixture();
    await expect
      .element(page.getByRole("region", { name: "Working file" }))
      .toBeVisible();

    f.editOutside("app-2", { tooLarge: true });

    await expect.element(page.getByText("Too large to show.")).toBeVisible();
    await expect
      .element(page.getByRole("region", { name: "Working file" }))
      .not.toBeInTheDocument();
    await page
      .getByRole("button", { name: `Mark ${conflicted} resolved` })
      .click();
    expect(f.stages).toEqual([
      expect.objectContaining({ path: conflicted, revision: "app-2" }),
    ]);
  });

  it("commits and amends only once every conflict is resolved", async () => {
    await fixture();
    await page.getByRole("textbox", { name: "Commit subject" }).fill("Merge");
    await page
      .getByRole("button", { name: "Mark resolved…", exact: true })
      .click();
    await page.getByRole("button", { name: "Mark resolved anyway" }).click();
    const commit = page.getByRole("button", { name: "Commit", exact: true });
    await expect.element(commit).toBeDisabled();

    await page.getByRole("checkbox", { name: "Amend last commit" }).click();
    await page.getByRole("textbox", { name: "Commit subject" }).fill("Reword");
    await expect
      .element(page.getByRole("button", { name: "Amend commit" }))
      .toBeDisabled();
  });

  it("keeps a block resolution and its undo when whole-file replacement is cancelled", async () => {
    const f = await fixture();
    await page.getByRole("button", { name: "Keep topic" }).click();
    const undo = page.getByRole("button", { name: /^Undo line/ });
    await expect.element(undo).toBeEnabled();

    await page.getByRole("button", { name: "Whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep main" }).click();
    const prompt = page.getByRole("alertdialog");
    await expect.element(prompt).toMatchTextContent(conflicted);
    const cancel = prompt.getByRole("button", { name: "Cancel" });
    await expect.element(cancel).toHaveFocus();
    await cancel.click();

    await expect.element(prompt).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Whole file" }))
      .toHaveFocus();
    expect(f.choices).toEqual([]);
    await undo.click();
    await expect
      .poll(() => f.edits.at(-1)?.text)
      .toBe(`${marker.join("\n")}\n`);
  });

  it("restores the conflict of a resolved file after asking and opens it", async () => {
    const f = await fixture();
    await row(removed).click();
    await page.getByRole("button", { name: "Whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep topic" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Replace and stage", exact: true })
      .click();
    await expect.element(row(removed)).not.toBeInTheDocument();

    const restore = page.getByRole("button", {
      name: `Restore conflict in ${removed}`,
    });
    await restore.click();
    expect(f.restores).toEqual([]);
    await page
      .getByRole("button", { name: "Restore conflict", exact: true })
      .click();

    await expect.element(row(removed)).toHaveAttribute("aria-pressed", "true");
    expect(f.restores).toEqual([
      expect.objectContaining({
        path: removed,
        revision: "resolved-removed-1",
      }),
    ]);
    await expect.element(restore).not.toBeInTheDocument();
  });

  it("shows a file renamed on both sides as one conflict with one choice", async () => {
    const renamed = (
      path: string,
      kind: ConflictFile["kind"],
      side: ConflictFile["stages"][number]["side"],
    ): ConflictFile => ({
      ...app.file,
      path,
      kind,
      revision: path,
      openRegions: 0,
      stages: app.file.stages.filter((stage) => stage.side === side),
    });
    const f = await fixture({
      files: [
        renamed("ours.txt", "added-in-current", "current"),
        renamed("theirs.txt", "added-in-incoming", "incoming"),
        renamed("was.txt", "both-deleted", "base"),
      ],
      renames: [
        {
          from: "was.txt",
          current: "ours.txt",
          incoming: "theirs.txt",
          revision: "rename-1",
        },
      ],
    });
    await expect
      .element(page.getByRole("region", { name: "Conflicted files" }))
      .toMatchTextContent("Conflicted files");
    await expect
      .element(row("was.txt"))
      .toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Keep name from topic" }).click();
    const prompt = page.getByRole("alertdialog");
    await expect.element(prompt).toMatchTextContent("Delete ours.txt");
    await prompt.getByRole("button", { name: "Keep name from topic" }).click();

    await expect.element(row("was.txt")).not.toBeInTheDocument();
    expect(f.renameChoices).toEqual([
      expect.objectContaining({
        path: "was.txt",
        revision: "rename-1",
        choice: "incoming",
      }),
    ]);
  });

  it("shows both versions of a conflicted image with the branch they come from", async () => {
    await fixture();
    await row(logo).click();
    for (const branch of ["main", "topic"])
      await expect
        .element(page.getByRole("img", { name: `${logo} in ${branch}` }))
        .toBeVisible();
  });

  it("confirms before marking a file with markers resolved", async () => {
    const f = await fixture();
    const resolve = page.getByRole("button", {
      name: "Mark resolved…",
      exact: true,
    });
    await resolve.click();
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    await expect.element(cancel).toHaveFocus();
    await cancel.click();
    await expect
      .element(page.getByRole("button", { name: "Mark resolved anyway" }))
      .not.toBeInTheDocument();

    await resolve.click();
    await page.getByRole("button", { name: "Mark resolved anyway" }).click();

    await expect.element(row(conflicted)).not.toBeInTheDocument();
    await expect
      .element(
        page.getByRole("button", { name: `Staged ${conflicted}`, exact: true }),
      )
      .toBeVisible();
    expect(f.stages.map((command) => command.allowMarkers)).toEqual([
      false,
      false,
      true,
    ]);
    expect(f.stages[2]).toMatchObject({ path: conflicted, revision: "app-1" });
  });

  it("asks one question at a time about a conflicted file", async () => {
    await fixture();
    const resolve = page.getByRole("button", {
      name: "Mark resolved…",
      exact: true,
    });
    await page.getByRole("button", { name: "Keep whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep main" }).click();

    await expect
      .element(
        page.getByRole("button", { name: "Replace and stage", exact: true }),
      )
      .toBeVisible();
    await expect.element(resolve).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await resolve.click();

    await expect
      .element(page.getByRole("button", { name: "Mark resolved anyway" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Keep whole file" }))
      .not.toBeInTheDocument();
  });

  it("offers only the whole-file choices a file deleted on one side has", async () => {
    const f = await fixture();
    await row(removed).click();
    await expect.element(page.getByText("No file")).toBeVisible();

    await page.getByRole("button", { name: "Whole file" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "Keep main" }))
      .not.toBeInTheDocument();
    await page.getByRole("menuitem", { name: "Keep deletion" }).click();
    const prompt = page.getByRole("alertdialog");
    await expect.element(prompt).toMatchTextContent(removed);
    await prompt.getByRole("button", { name: "Cancel" }).click();
    expect(f.choices).toEqual([]);

    await page.getByRole("button", { name: "Whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep deletion" }).click();
    await prompt
      .getByRole("button", { name: "Delete and stage", exact: true })
      .click();
    await expect.element(row(removed)).not.toBeInTheDocument();
    expect(f.choices).toEqual([
      expect.objectContaining({
        files: [{ path: removed, revision: "removed-1" }],
        choice: "delete",
      }),
    ]);
  });

  it("keeps one side of every selected file at once", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await row(removed).click({ modifiers: ["ControlOrMeta"] });
    await expect
      .element(row(conflicted))
      .toHaveAttribute("aria-pressed", "true");
    await row(removed).click({ button: "right" });
    await expect
      .element(page.getByRole("menuitem", { name: /Keep main/ }))
      .not.toBeInTheDocument();
    await page.getByRole("menuitem", { name: "Keep topic…" }).click();
    expect(f.choices).toEqual([]);
    await page
      .getByRole("button", { name: "Replace and stage", exact: true })
      .click();

    await expect.element(row(conflicted)).not.toBeInTheDocument();
    await expect.element(row(removed)).not.toBeInTheDocument();
    expect(f.choices).toEqual([
      expect.objectContaining({
        files: [
          { path: conflicted, revision: "app-1" },
          { path: removed, revision: "removed-1" },
        ],
        choice: "incoming",
      }),
    ]);
  });

  it("names every file a choice for several files replaces", async () => {
    await fixture();
    await row(removed).click();
    await row(logo).click({ modifiers: ["ControlOrMeta"] });
    await row(conflicted).click();
    await row(removed).click({ modifiers: ["ControlOrMeta"] });
    await row(conflicted).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Keep .*…$/ }).click();
    const question = page.getByRole("alertdialog");
    await expect.element(question.getByText("app.ts")).toBeVisible();
    await expect.element(question.getByText("removed.ts")).toBeVisible();
  });

  it("offers the draft of a file that was resolved elsewhere", async () => {
    const f = await fixture();
    await row(conflicted).click();
    await page.getByRole("button", { name: "Edit from line 1" }).click();
    const field = page.getByRole("textbox", { name: "Conflict text" });
    await field.fill("mine");

    f.resolveOutside(conflicted);

    const notice = page
      .getByRole("alert")
      .filter({ hasText: "app.ts was resolved elsewhere" });
    await expect
      .element(notice.getByRole("button", { name: "Copy draft" }))
      .toBeVisible();
    await notice.getByRole("button", { name: "Dismiss notification" }).click();
    await expect.element(notice).not.toBeInTheDocument();
  });

  it("opens the file menu from the name above a conflict", async () => {
    await fixture();
    await row(conflicted).click();
    await page.getByRole("button", { name: "app.ts actions" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: "Copy path", exact: true }))
      .toBeVisible();
  });

  it("finds a marker by the branch name it shows", async () => {
    await fixture();
    await row(conflicted).click();
    await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
    await page.getByRole("textbox", { name: /^Find in/ }).fill("<<<<<<< main");
    await expect.element(page.getByText("1/1", { exact: true })).toBeVisible();
  });

  it("opens the nearest selected file when the open one leaves the selection", async () => {
    await fixture();
    await row(conflicted).click();
    await row(removed).click({ modifiers: ["ControlOrMeta"] });
    await row(conflicted).click({ modifiers: ["ControlOrMeta"] });

    await expect
      .element(row(conflicted))
      .toHaveAttribute("aria-pressed", "false");
    await expect.element(row(removed)).toHaveAttribute("aria-pressed", "true");
    await expect.element(row(removed)).toHaveFocus();
  });

  it("asks only about the files the filter shows and drops the question when one changes", async () => {
    const f = await fixture();
    await page
      .getByRole("textbox", { name: "Filter changed files" })
      .fill("app");
    await page
      .getByRole("button", { name: "Folder src/", exact: true })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Keep topic…" }).click();
    const question = page.getByRole("alertdialog");
    await expect.element(question).toBeVisible();

    f.editOutside("app-2", {});

    await expect.element(question).not.toBeInTheDocument();
    expect(f.choices).toEqual([]);
  });

  it("shows a failed whole-file choice as a toast and keeps the conflict", async () => {
    await fixture();
    await row(logo).click();
    await page.getByRole("button", { name: "Whole file" }).click();
    await page.getByRole("menuitem", { name: "Keep topic" }).click();
    await page
      .getByRole("button", { name: "Replace and stage", exact: true })
      .click();
    await expect
      .element(page.getByText("The conflict changed on disk."))
      .toBeVisible();
    await expect.element(row(logo)).toBeVisible();
  });
});
