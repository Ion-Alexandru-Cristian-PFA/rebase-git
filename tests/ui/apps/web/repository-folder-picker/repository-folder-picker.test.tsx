import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  EnvironmentFilesystemApi,
  type ListEnvironmentDirectory,
} from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import {
  type InitializeRepository,
  RepositoryCatalogApi,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import { catalogEntry } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { RepositoryFolderPicker } from "#web/features/repository-folder-picker/repository-folder-browser.tsx";
import type { FolderStart } from "#web/features/repository-folder-picker/use-folder-browser.ts";

describe("repository folder picker", () => {
  it("clears the selection only when the filter hides the selected folder", async () => {
    await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });
    const filter = picker.getByRole("textbox", {
      name: "Filter current directory",
    });
    const open = picker.getByRole("button", { name: "Open project" });

    await picker
      .getByRole("button", { name: /^storefront Repository/ })
      .click();
    await filter.fill("STORE");
    await expect
      .element(picker.getByRole("button", { name: "Open storefront" }))
      .toBeEnabled();
    await filter.fill("notes");
    await expect.element(open).toBeDisabled();

    await picker.getByRole("button", { name: /^notes-app Folder/ }).click();
    await filter.fill("store");
    await expect.element(open).toBeDisabled();
    await filter.clear();
    await expect.element(open).toBeDisabled();
  });

  it("initializes a selected folder only after asking for it", async () => {
    const { initialized, opened } = await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker
      .getByRole("button", { name: /^storefront Repository/ })
      .click();
    await expect
      .element(picker.getByRole("button", { name: "Initialize repository" }))
      .not.toBeInTheDocument();
    await picker.getByRole("button", { name: /^notes-app Folder/ }).click();
    await expect
      .element(picker.getByRole("button", { name: "Open folder" }))
      .toBeEnabled();
    await picker.getByRole("button", { name: "Initialize repository" }).click();
    await expect
      .element(picker.getByRole("textbox", { name: "Initial branch" }))
      .toHaveValue("trunk");
    await picker.getByRole("button", { name: "Initialize notes-app" }).click();

    await expect.poll(() => opened.mock.calls.length).toBe(1);
    expect(initialized).toEqual([
      { path: "/home/alex/code/notes-app", branch: "trunk" },
    ]);
  });

  it("creates a repository in a new folder named in place", async () => {
    const { initialized } = await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker.getByRole("button", { name: "Create a repository" }).click();
    await userEvent.keyboard("billing-worker");
    await expect
      .element(picker.getByRole("button", { name: "Create billing-worker" }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => initialized)
      .toEqual([{ path: "/home/alex/code/billing-worker", branch: "trunk" }]);
  });

  it("offers to initialize the entered folder when it holds no repository", async () => {
    const { initialized } = await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker.getByRole("button", { name: /^notes-app Folder/ }).dblClick();

    await expect
      .element(picker.getByText("This folder is empty"))
      .toBeVisible();
    await picker.getByRole("button", { name: "Initialize repository" }).click();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => initialized)
      .toEqual([{ path: "/home/alex/code/notes-app", branch: "trunk" }]);
  });

  it("starts near the given folder and lists hidden folders for a leading dot", async () => {
    const { listed } = await renderPicker({ folder: "/home/alex/gone" });
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker
      .getByRole("textbox", { name: "Filter current directory" })
      .fill(".dot");

    await expect
      .element(picker.getByRole("button", { name: /^\.dotfiles Repository/ }))
      .toBeVisible();
    expect(listed).toEqual([
      { path: "/home/alex/gone", nearest: true },
      { path: "/home/alex/gone", nearest: true, includeHidden: true },
    ]);
  });

  it("asks for the new repository's name right away when creating a repository", async () => {
    await renderPicker({ naming: true });

    await expect
      .element(page.getByRole("textbox", { name: "Repository name" }))
      .toHaveFocus();
  });

  it("opens the first match with Enter and keeps the keyboard in the filter between folders", async () => {
    const { opened, remembered } = await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });
    const filter = picker.getByRole("textbox", {
      name: "Filter current directory",
    });
    await expect.element(filter).toHaveFocus();

    await userEvent.keyboard("notes{ArrowDown}{Enter}");
    await expect
      .element(picker.getByText("This folder is empty"))
      .toBeVisible();
    await expect.element(filter).toHaveFocus();
    await picker.getByRole("button", { name: "Parent directory" }).click();
    await expect.element(filter).toHaveFocus();

    await userEvent.keyboard("nothing{Escape}");
    await expect.element(filter).toHaveValue("");
    await userEvent.keyboard("store{Control>}{Enter}{/Control}");
    expect(opened).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => opened.mock.calls.length).toBe(1);
    expect(remembered).toEqual(["/home/alex/code/storefront"]);
  });

  it("opens a repository with a double click", async () => {
    const { opened, remembered } = await renderPicker();

    await page
      .getByRole("button", { name: /^storefront Repository/ })
      .dblClick();

    await expect.poll(() => opened.mock.calls.length).toBe(1);
    expect(remembered).toEqual(["/home/alex/code/storefront"]);
  });

  it("names the repository it opens when a folder inside it is selected", async () => {
    const { remembered } = await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker
      .getByRole("button", { name: /^storefront Repository/ })
      .click();
    await userEvent.keyboard("{ArrowRight}");
    await picker.getByRole("button", { name: /^src Folder/ }).click();
    await picker.getByRole("button", { name: "Open storefront" }).click();

    await expect.poll(() => remembered).toEqual(["/home/alex/code/storefront"]);
  });

  it.each(["click", "double-click", "Enter", "ArrowRight"])(
    "explains a bare repository instead of going inside on %s",
    async (how) => {
      await renderPicker();
      const picker = page.getByRole("dialog", { name: "Open a folder" });
      const bare = picker.getByRole("button", {
        name: /^upstream\.git Bare repository/,
      });

      if (how === "click") await bare.click();
      else if (how === "double-click") await bare.dblClick();
      else {
        await picker
          .getByRole("textbox", { name: "Filter current directory" })
          .fill("upstream");
        await userEvent.keyboard(`{ArrowDown}{${how}}`);
      }

      await expect
        .element(picker.getByText("This is a bare repository."))
        .toBeVisible();
      await expect.element(bare).toHaveAttribute("aria-pressed", "true");
      await expect
        .element(picker.getByRole("button", { name: "Open project" }))
        .toBeDisabled();
    },
  );

  it("clears a refused branch name's error once the name changes", async () => {
    await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });
    const problem = picker.getByText("This isn't a valid branch name.");

    await picker.getByRole("button", { name: /^notes-app Folder/ }).click();
    await picker.getByRole("button", { name: "Initialize repository" }).click();
    const branch = picker.getByRole("textbox", { name: "Initial branch" });
    await branch.fill("bad name");
    await picker.getByRole("button", { name: "Initialize notes-app" }).click();
    await expect.element(problem).toBeVisible();
    await branch.fill("main");

    await expect.element(problem).not.toBeInTheDocument();
  });

  it("keeps the current folder in view at the end of a long path", async () => {
    await renderPicker();
    const picker = page.getByRole("dialog", { name: "Open a folder" });

    await picker.getByRole("button", { name: /^notes-app Folder/ }).dblClick();

    await expect
      .element(picker.getByRole("button", { name: "notes-app", exact: true }))
      .toBeInViewport({ ratio: 1 });
  });
});

const codeFolder = "/home/alex/code";
const longPath = Array.from({ length: 12 }, (_, index) => ({
  name: `a-long-folder-${index}`,
  path: `/long-${index}`,
}));

function listing(path: string, includeHidden = false) {
  const folder = (name: string, kind = "Folder") => ({
    kind,
    name,
    path: `${path}/${name}`,
    type: "directory" as const,
  });
  return {
    path,
    parentPath: codeFolder,
    breadcrumbs: [...longPath, { name: path.split("/").at(-1) ?? path, path }],
    entries:
      path === codeFolder
        ? [
            ...(includeHidden ? [folder(".dotfiles", "Repository")] : []),
            folder("notes-app"),
            folder("storefront", "Repository"),
            folder("upstream.git", "Bare repository"),
          ]
        : path === `${codeFolder}/storefront`
          ? [folder("src")]
          : [],
    ...(path.startsWith(`${codeFolder}/storefront`)
      ? { repositoryPath: `${codeFolder}/storefront` }
      : {}),
    truncated: false,
  };
}

async function renderPicker(start: FolderStart = {}) {
  const listed: ListEnvironmentDirectory[] = [];
  const initialized: InitializeRepository[] = [];
  const remembered: string[] = [];
  const opened = vi.fn();
  await render(
    <RepositoryFolderPicker
      onOpenChange={() => {}}
      onRepositoryOpened={opened}
      open
      start={start}
    />,
    {
      environment: {
        requests: fakeRequests(
          respond(EnvironmentFilesystemApi.listDirectory, (input) => {
            listed.push(input);
            return listing(
              input.nearest ? codeFolder : (input.path ?? codeFolder),
              input.includeHidden,
            );
          }),
          respond(RepositoryCatalogApi.defaults, () => ({
            cloneFolder: "/home/alex/code",
            initialBranch: "trunk",
          })),
          respond(RepositoryCatalogApi.remember, ({ path }) => {
            remembered.push(path);
            return catalogEntry({ name: "storefront", path });
          }),
          respond(RepositoryCatalogApi.initialize, (input) => {
            if (input.branch.includes(" "))
              throw rejected({
                _tag: "RepositoryNotCreated",
                reason: "InvalidBranch",
              });
            initialized.push(input);
            return catalogEntry({ name: "notes-app", path: input.path });
          }),
        ),
      },
    },
  );
  return { initialized, listed, opened, remembered };
}
