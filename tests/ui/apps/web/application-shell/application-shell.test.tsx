import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type EnvironmentDirectory,
  EnvironmentFilesystemApi,
} from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import {
  type RememberedRepository,
  RepositoryCatalogApi,
  type RepositoryCatalogEntry,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  idleOperation,
  noSubscriptions,
  rejected,
  respond,
  unanswered,
} from "#tests-support/fake-requests.ts";
import {
  catalogEntry,
  repositoryRefs,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { historyCommit, storeHistory } from "#tests-support/history.ts";
import { pairingSession, render } from "#tests-support/render.tsx";
import type { LocalEnvironmentSession } from "#web/app/environment/local-environment-session.ts";
import { ApplicationShell } from "#web/app/shell/application-shell.tsx";
import { RepositoryWorkspace } from "#web/app/workspace/repository-workspace.tsx";
import { WorkspacePanel } from "#web/features/workspace-panel/workspace-panel.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

vi.mock("#web/features/settings/settings-panel.tsx", () => ({
  SettingsPanel: () => {
    throw new Error("Failed to fetch dynamically imported module");
  },
}));

describe("application shell", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", window.location.pathname);
  });

  it("opens repository settings from the list without opening its graph", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    await page
      .getByRole("button", { name: "Project settings for rebase-test" })
      .first()
      .click();
    await expect
      .element(page.getByRole("main", { name: "Project settings" }))
      .toBeVisible();
    expect(connected.recordOpened).not.toHaveBeenCalled();
    await expect
      .element(page.getByRole("combobox", { name: "Order commits by" }))
      .toBeVisible();
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await expect
      .element(page.getByRole("main", { name: "Open project" }))
      .toBeVisible();
  });

  it("returns to the same graph selection from repository settings and applies saved ordering", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    await page
      .getByRole("main", { name: "Open project" })
      .getByRole("option")
      .first()
      .click();
    const graph = page.getByRole("grid", { name: "Commit history" });
    const commit = graph.getByRole("row", { name: /^cached commit,/ });
    await expect.element(commit).toBeVisible();
    await commit.click();
    const graphElement = graph.element();
    await page
      .getByRole("navigation", { name: "Projects" })
      .getByRole("button", { name: "Project settings for rebase-test" })
      .click();
    await expect
      .element(page.getByRole("main", { name: "Project settings" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("navigation", { name: "Branches" }))
      .not.toBeInTheDocument();
    await page.getByRole("combobox", { name: "Order commits by" }).click();
    await page.getByRole("option", { name: "Date" }).click();
    await page
      .getByRole("button", { name: "Open rebase-test", exact: true })
      .click();
    await expect.element(commit).toBeVisible();
    expect(graph.element()).toBe(graphElement);
    await expect.element(commit).toHaveAttribute("aria-selected", "true");
    await expect
      .element(page.getByRole("navigation", { name: "Branches" }))
      .toBeVisible();
    await page
      .getByRole("button", { name: "Project settings for rebase-test" })
      .click();
    await expect
      .element(page.getByRole("combobox", { name: "Order commits by" }))
      .toHaveTextContent("Date");
  });

  it("closes each screen to the button that opened it", async () => {
    const connected = await connectedSession();
    await renderShell(connected.session);
    const launcher = page.getByRole("main", { name: "Open project" });
    await launcher.getByRole("option").first().click();
    const graph = page.getByRole("grid", { name: "Commit history" });
    await expect.element(graph).toBeVisible();

    const openProject = page.getByRole("button", {
      name: "Open project",
      exact: true,
    });
    await openProject.click();
    await page
      .getByRole("searchbox", { name: "Search repositories" })
      .fill("payments");
    await userEvent.keyboard("{Escape}");
    await expect.element(launcher).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(graph).toBeVisible();
    await expect.element(openProject).toHaveFocus();

    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    await settings.click();
    await expect
      .element(page.getByRole("button", { name: "Reload" }))
      .toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(settings).toHaveFocus();

    const projectSettings = page.getByRole("button", {
      name: "Project settings for rebase-test",
    });
    await projectSettings.click();
    await expect
      .element(
        page.getByRole("button", { name: "Open rebase-test", exact: true }),
      )
      .toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Back" }).click();
    await expect.element(projectSettings).toHaveFocus();
    await expect.element(graph).toBeVisible();

    await projectSettings.click();
    await expect.element(graph).not.toBeInTheDocument();
    await expect
      .poll(() => projectSettings.element() === document.activeElement)
      .toBe(false);
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Escape}");
    await expect.element(projectSettings).toHaveFocus();
    await expect.element(graph).toBeVisible();
  });

  it("opens the repository chosen in the folder picker", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    const picker = await chooseFolder("repo");
    await expect.element(picker).not.toBeInTheDocument();
    await expect
      .element(
        page
          .getByRole("grid", { name: "Commit history" })
          .getByRole("row", { name: /^cached commit,/ }),
      )
      .toBeVisible();
  });

  it("opens a linked worktree in the project it belongs to", async () => {
    const connected = await connectedSession((repository) => ({
      ...repository,
      worktreePath: "/repo-hotfix",
    }));
    await renderShell(connected.session);

    await chooseFolder("repo");

    await expect.poll(() => document.title).toBe("rebase-test, hotfix");
    await expect
      .poll(() => new URL(window.location.href).searchParams.get("worktree"))
      .toBe("/repo-hotfix");
  });

  it("opens a newly remembered repository even when later catalog reads fail", async () => {
    const connected = await connectedSession();
    connected.catalogReads
      .mockReturnValueOnce({ repositories: [] })
      .mockImplementation(() => {
        throw unanswered;
      });
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    await chooseFolder("repo");
    await expect
      .element(
        page
          .getByRole("grid", { name: "Commit history" })
          .getByRole("row", { name: /^cached commit,/ }),
      )
      .toBeVisible();
    await expect
      .element(
        page
          .getByRole("navigation", { name: "Projects" })
          .getByRole("button", { name: "Project settings for rebase-test" }),
      )
      .toBeVisible();
  });

  it("explains why a chosen folder cannot be opened", async () => {
    const connected = await connectedSession(() => {
      throw rejected({
        _tag: "RepositoryPathRejected",
        reason: "NotRepository",
      });
    });
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    const picker = await chooseFolder("repo");
    await expect
      .element(picker.getByText("This folder is not a Git repository."))
      .toBeVisible();
  });

  it("renders the empty project shell and focuses repository search", async () => {
    await renderShell();

    await expect
      .element(page.getByRole("region", { name: "Rebase application" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("navigation", { name: "Projects" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Projects" }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("main", { name: "Open project" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("searchbox", { name: "Search repositories" }))
      .toHaveFocus();
    await expect
      .element(page.getByRole("button", { name: "Browse files" }))
      .toBeDisabled();
  });

  it.each([
    ["ExpiredPairing", "This link has expired"],
    ["PairingAlreadyUsed", "This link was already used"],
    ["InvalidPairing", "This link is no longer valid"],
  ] as const)("shows only what went wrong for %s", async (failure, reason) => {
    await renderShell(pairingSession(failure));

    await expect
      .element(page.getByRole("heading", { name: reason }))
      .toBeVisible();
    await expect
      .element(page.getByRole("alert"))
      .toMatchTextContent("Run “rebase open” to get a new link.");
    await expect.element(page.getByRole("button")).not.toBeInTheDocument();
  });

  it("hides remembered repositories when the device must pair again", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    const repositories = page
      .getByRole("main", { name: "Open project" })
      .getByRole("option");
    await expect.element(repositories.first()).toBeVisible();

    connected.requirePairing();

    await expect
      .element(page.getByText("This browser isn't connected to Rebase"))
      .toBeInTheDocument();
    expect(repositories.elements()).toHaveLength(0);
  });

  it("opens the project launcher from expanded and collapsed sidebars", async () => {
    await renderShell();

    const repositorySearch = page.getByRole("searchbox", {
      name: "Search repositories",
    });
    const projectFilter = page.getByRole("textbox", {
      name: "Filter projects",
    });
    await projectFilter.fill("rebase");
    await page.getByRole("button", { name: "Open project" }).click();
    await expect.element(repositorySearch).toHaveFocus();

    await page
      .getByRole("button", { name: "Collapse Projects sidebar" })
      .click();
    await expect
      .element(page.getByRole("heading", { level: 1, name: "Projects" }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Open project" }).click();
    await expect.element(repositorySearch).toHaveFocus();

    await page.getByRole("button", { name: "Expand Projects sidebar" }).click();
    await expect.element(projectFilter).toHaveValue("rebase");
  });

  it("resizes the branches sidebar within its configured bounds", async () => {
    await renderRepositoryWorkspace();
    const branches = page.getByRole("navigation", { name: "Branches" });
    const handle = page.getByRole("separator", {
      name: "Resize branches sidebar",
    });
    const width = () => branches.element().getBoundingClientRect().width;
    const initialWidth = width();

    await handle.click();
    await expect.element(handle).toHaveFocus();
    await userEvent.keyboard("{ArrowRight>30}");

    const maximumWidth = width();
    expect(maximumWidth).toBeGreaterThan(initialWidth);
    expect(maximumWidth).toBeGreaterThanOrEqual(639);
    expect(maximumWidth).toBeLessThanOrEqual(641);

    await userEvent.keyboard("{ArrowLeft>60}");

    const minimumWidth = width();
    expect(minimumWidth).toBeLessThan(initialWidth);
    expect(minimumWidth).toBeGreaterThanOrEqual(191);
    expect(minimumWidth).toBeLessThanOrEqual(193);
  });

  it("keeps cached commit rows visible while reconnecting", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="0.0.2-test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    await page
      .getByRole("main", { name: "Open project" })
      .getByRole("option")
      .filter({ hasText: "rebase-test" })
      .first()
      .click();
    const commit = page
      .getByRole("grid", { name: "Commit history" })
      .getByRole("row", { name: /^cached commit,/ });
    await expect.element(commit).toBeVisible();

    connected.disconnect();

    await expect.element(commit).toBeVisible();
    await commit.click();
    await expect.element(commit).toHaveAttribute("aria-selected", "true");
    const settings = page.getByRole("button", {
      name: "Project settings for rebase-test",
    });
    await settings.click();
    await expect
      .element(page.getByRole("heading", { name: "rebase-test settings" }))
      .toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(settings).toHaveFocus();
    await expect.element(commit).toBeVisible();
    await expect.element(commit).toHaveAttribute("aria-selected", "true");
    await page
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await page.getByRole("button", { name: "Open rebase-test" }).click();
    await expect.element(commit).toBeVisible();
    expect(connected.recordOpened).toHaveBeenCalledTimes(1);
  });

  it("keeps the app usable when the settings code cannot be loaded", async () => {
    const connected = await connectedSession();
    await renderShell(connected.session);
    const settings = page.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    await expect.element(settings).toBeVisible();
    connected.disconnect();

    await settings.click();
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Settings can't load while Rebase is offline.");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("main", { name: "Open project" }))
      .toBeVisible();

    connected.reconnect();
    await settings.click();
    await expect
      .element(page.getByRole("button", { name: "Reload" }))
      .toHaveFocus();
  });

  it("goes back to the project from settings and from Open project", async () => {
    const connected = await connectedSession();
    await renderShell(connected.session);
    const projects = page.getByRole("navigation", { name: "Projects" });
    const graph = page.getByRole("grid", { name: "Commit history" });
    await page
      .getByRole("main", { name: "Open project" })
      .getByRole("option")
      .first()
      .click();
    await expect.poll(() => document.title).toBe("rebase-test, main");
    await expect
      .poll(() => new URL(window.location.href).searchParams.has("project"))
      .toBe(true);

    await projects
      .getByRole("button", { name: "Open project", exact: true })
      .click();
    await expect.poll(() => document.title).toBe("Rebase");
    window.history.back();
    await expect.element(graph).toBeVisible();

    await projects
      .getByRole("button", { name: "Project settings for rebase-test" })
      .click();
    const settings = page.getByRole("main", { name: "Project settings" });
    await expect.element(settings).toBeVisible();
    window.history.back();
    await expect.element(settings).not.toBeInTheDocument();
    await expect.element(graph).toBeVisible();
  });

  it("remembers that the projects sidebar was collapsed", async () => {
    const first = await renderShell();
    await page
      .getByRole("button", { name: "Collapse Projects sidebar" })
      .click();
    await first.unmount();

    await renderShell();

    await expect
      .element(page.getByRole("button", { name: "Expand Projects sidebar" }))
      .toBeVisible();
  });

  it("filters open projects by name only while the sidebar is expanded", async () => {
    const connected = await connectedSession();
    await render(
      <ApplicationShell
        desktopUpdates={undefined}
        productVersion="test"
        repositoryFilesystem={undefined}
        session={connected.session}
      />,
    );
    await page
      .getByRole("main", { name: "Open project" })
      .getByRole("option")
      .filter({ hasText: "rebase-test" })
      .first()
      .click();
    const sidebarProject = page.getByRole("button", {
      name: "Open rebase-test",
    });
    const filter = page.getByRole("textbox", { name: "Filter projects" });

    await filter.fill("payments");
    await expect.element(sidebarProject).not.toBeInTheDocument();

    await page
      .getByRole("button", { name: "Collapse Projects sidebar" })
      .click();
    await expect
      .element(page.getByRole("button", { name: "rebase-test", exact: true }))
      .toBeVisible();

    await page.getByRole("button", { name: "Expand Projects sidebar" }).click();
    await expect.element(filter).toHaveValue("payments");
    await expect.element(sidebarProject).not.toBeInTheDocument();

    await filter.fill(" REBASE ");
    await expect.element(sidebarProject).toBeVisible();

    await filter.fill("payments");
    await userEvent.keyboard("{Escape}");
    await expect.element(filter).toHaveValue("");
    await expect.element(sidebarProject).toBeVisible();
  });
});

const connectingSession: LocalEnvironmentSession = {
  getSnapshot: () => connecting,
  start: () => undefined,
  stop: () => undefined,
  subscribe: () => () => undefined,
};
const connecting = { _tag: "Connecting" } as const;

async function chooseFolder(name: string) {
  await page.getByRole("button", { name: "Browse files" }).click();
  const picker = page.getByRole("dialog", { name: "Choose project" });
  await picker
    .getByRole("button", { name: new RegExp(`^${name} Repository`) })
    .click();
  await picker
    .getByRole("button", { name: `Open ${name}`, exact: true })
    .click();
  return picker;
}

async function renderShell(session = connectingSession) {
  return render(
    <ApplicationShell
      desktopUpdates={undefined}
      productVersion="0.0.2-test"
      repositoryFilesystem={undefined}
      session={session}
    />,
  );
}

async function renderRepositoryWorkspace() {
  return render(
    <div style={{ height: 720, width: 1280 }}>
      <RepositoryScopeProvider scope={repositoryScope()}>
        <WorkspacePanel.Sessions>
          <RepositoryWorkspace
            onRemoved={() => {}}
            repositoryName="rebase-test"
          />
        </WorkspacePanel.Sessions>
      </RepositoryScopeProvider>
    </div>,
  );
}

async function connectedSession(
  remember: (repository: RepositoryCatalogEntry) => RememberedRepository = (
    repository,
  ) => repository,
) {
  const environmentId = "00000000-0000-4000-8000-000000000020";
  const repositoryId = "00000000-0000-4000-8000-000000000021";
  const oid = "c".repeat(40);
  const commit = historyCommit(oid, [], 1_777_777_777, "cached commit");
  const root = { name: "main", oid, type: "branch" as const };
  const repository = catalogEntry({ id: repositoryId, name: "rebase-test" });
  const recordOpened = vi.fn(() => repository);
  const home: EnvironmentDirectory = {
    path: "/",
    breadcrumbs: [{ name: "/", path: "/" }],
    entries: [
      { kind: "Repository", name: "repo", path: "/repo", type: "directory" },
    ],
    truncated: false,
  };
  const refs = repositoryRefs({
    branches: [{ name: "main", target: oid, worktreePath: "/repo" }],
    repositoryId,
    worktrees: [
      { head: { branch: "main", commit: oid }, main: true, path: "/repo" },
      {
        head: { branch: "hotfix", commit: oid },
        main: false,
        path: "/repo-hotfix",
      },
    ],
  });
  const catalogReads = vi.fn(() => ({ repositories: [repository] }));
  const requests = fakeRequests(
    idleOperation,
    respond(RepositoryCatalogApi.list, catalogReads),
    respond(RepositoryCatalogApi.recordOpened, recordOpened),
    respond(EnvironmentFilesystemApi.listDirectory, () => home),
    respond(RepositoryCatalogApi.remember, () => remember(repository)),
    respond(RepositoryRefsApi.read, async () => refs),
  );
  const listeners = new Set<() => void>();
  let state: ReturnType<LocalEnvironmentSession["getSnapshot"]> = {
    _tag: "Connected",
    environmentId,
    requests,
    subscribe: noSubscriptions,
  };
  await storeHistory(environmentId, repositoryId, [commit], [root]);
  const session: LocalEnvironmentSession = {
    getSnapshot: () => state,
    start: () => undefined,
    stop: () => undefined,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const connected = state;
  const publish = (next: typeof state) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    catalogReads,
    disconnect: () =>
      publish({ _tag: "Reconnecting", attempt: 1, environmentId }),
    reconnect: () => publish(connected),
    recordOpened,
    requirePairing: () => publish({ _tag: "PairingRequired" }),
    session,
  };
}
