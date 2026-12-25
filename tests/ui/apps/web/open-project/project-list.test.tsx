import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { EnvironmentFilesystemApi } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { SourceControlApi } from "#contracts/source-control/source-control.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import { catalogEntry } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { OpenProjectScreen } from "#web/features/open-project/open-project-screen.tsx";

describe("projects on the open project screen", () => {
  it("shows ten projects until asked for all", async () => {
    await render(
      <OpenProjectScreen
        onOpenRepository={() => {}}
        onOpenSettings={() => {}}
        onRepositoryRemembered={() => {}}
      />,
      {
        environment: {
          requests: fakeRequests(
            respond(RepositoryCatalogApi.list, () => ({
              homeFolder: "/home/alex",
              repositories: Array.from({ length: 12 }, (_, index) =>
                catalogEntry({
                  id: `project-${index}`,
                  name: `project-${index}`,
                  path: `/home/alex/code/project-${index}`,
                  lastOpenedAt: new Date(
                    Date.UTC(2026, 8, 30 - index),
                  ).toISOString(),
                }),
              ),
            })),
            respond(SourceControlApi.cloneable, () => []),
          ),
        },
      },
    );
    const projects = page
      .getByRole("region", { name: "Projects" })
      .getByRole("option");

    await expect
      .element(projects.first())
      .toMatchTextContent(/project-0~\/code/);
    expect(projects.elements()).toHaveLength(10);

    await page.getByRole("button", { name: "Show all 12 projects" }).click();

    await expect.element(projects.nth(11)).toMatchTextContent("project-11");
    await expect
      .element(page.getByRole("searchbox", { name: "Search repositories" }))
      .toHaveFocus();
    expect(
      page.getByRole("button", { name: /^Show all/ }).elements(),
    ).toHaveLength(0);
  });

  it("opens the repository that holds a pasted path", async () => {
    const remembered = vi.fn();
    await render(
      <OpenProjectScreen
        onOpenRepository={() => {}}
        onOpenSettings={() => {}}
        onRepositoryRemembered={remembered}
      />,
      {
        environment: {
          requests: fakeRequests(
            respond(RepositoryCatalogApi.list, () => ({ repositories: [] })),
            respond(SourceControlApi.cloneable, () => []),
            respond(EnvironmentFilesystemApi.listDirectory, () => ({
              path: "/home/alex/code/storefront/src",
              breadcrumbs: [],
              entries: [],
              repositoryPath: "/home/alex/code/storefront",
              truncated: false,
            })),
            respond(RepositoryCatalogApi.remember, ({ path }) =>
              catalogEntry({ name: "storefront", path }),
            ),
          ),
        },
      },
    );

    await page
      .getByRole("searchbox", { name: "Search repositories" })
      .fill("~/code/storefront/src");
    await expect
      .element(page.getByRole("option", { name: /^Open storefront/ }))
      .toBeVisible();
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(remembered).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");

    await expect
      .poll(() => remembered.mock.calls[0]?.[0])
      .toMatchObject({ path: "/home/alex/code/storefront" });
  });

  it("offers a folder, a clone and a new repository on first run", async () => {
    await render(
      <OpenProjectScreen
        onOpenRepository={() => {}}
        onOpenSettings={() => {}}
        onRepositoryRemembered={() => {}}
      />,
      {
        environment: {
          requests: fakeRequests(
            respond(RepositoryCatalogApi.list, () => ({ repositories: [] })),
            respond(RepositoryCatalogApi.defaults, () => ({
              cloneFolder: "/home/alex/code",
              initialBranch: "main",
            })),
            respond(SourceControlApi.cloneable, () => []),
            respond(EnvironmentFilesystemApi.listDirectory, () => ({
              path: "/home/alex",
              breadcrumbs: [],
              entries: [],
              truncated: false,
            })),
          ),
        },
      },
    );
    const search = page.getByRole("searchbox", { name: "Search repositories" });

    await page.getByRole("button", { name: "Clone a repository" }).click();
    await expect.element(search).toHaveFocus();
    await expect
      .element(search)
      .toHaveAttribute("placeholder", "Git URL to clone");
    await expect
      .element(page.getByRole("button", { name: "Open a folder" }))
      .toBeVisible();
    await page.getByRole("button", { name: "Create a repository" }).click();
    await expect
      .element(page.getByRole("textbox", { name: "Repository name" }))
      .toHaveFocus();
  });
});
