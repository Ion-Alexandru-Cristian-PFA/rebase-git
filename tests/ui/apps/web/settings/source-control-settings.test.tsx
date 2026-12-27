import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { EnvironmentFilesystemApi } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import { GitInstallationApi } from "#contracts/git-installation/git-installation.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import {
  type WorktreeLocation,
  WorktreeLocationApi,
} from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  type BitbucketToken,
  SourceControlApi,
} from "#contracts/source-control/source-control.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  gitInstallation,
  sourceControlDiscovery,
} from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { SourceControlSettings } from "#web/features/settings/source-control-settings.tsx";

describe("source control settings", () => {
  it("shows the signed in accounts and switches GitHub off on the server", async () => {
    let enabled = true;
    const saved: unknown[] = [];
    await render(<SourceControlSettings />, {
      environment: {
        requests: fakeRequests(
          respond(SourceControlApi.discover, async () =>
            sourceControlDiscovery({
              github: {
                _tag: "SignedIn",
                kind: "github",
                enabled,
                version: "gh version 2.101.0 (2026-09-15)",
                accounts: [{ host: "github.com", account: "octo" }],
              },
              gitlab: {
                _tag: "SignedIn",
                kind: "gitlab",
                enabled: true,
                version: "glab 1.120.0 (78790114c)",
                accounts: [
                  { host: "gitlab.com", account: "tanuki" },
                  { host: "git.example.com", account: "tanuki" },
                ],
              },
            }),
          ),
          respond(SourceControlApi.setHostEnabled, async (input) => {
            saved.push(input);
            enabled = input.enabled;
          }),
        ),
      },
    });

    expect(page.getByText("octo", { exact: true }).elements()).toHaveLength(0);
    await page
      .getByRole("button", { name: "Show account on github.com" })
      .click();
    await expect
      .element(
        page.getByRole("button", { name: "Hide account octo on github.com" }),
      )
      .toHaveTextContent("octo");
    await expect
      .element(page.getByText(/on gitlab\.com, .* on git\.example\.com$/))
      .toBeVisible();
    const github = page.getByRole("switch", { name: "Use GitHub" });
    await expect.element(github).toBeChecked();

    await github.click();

    await expect.element(github).not.toBeChecked();
    expect(saved).toEqual([{ kind: "github", enabled: false }]);
  });

  it("keeps worktrees next to each project or in a chosen folder", async () => {
    let location: WorktreeLocation = { _tag: "Rebase" };
    await render(<SourceControlSettings />, {
      environment: {
        requests: fakeRequests(
          respond(SourceControlApi.discover, async () =>
            sourceControlDiscovery({}),
          ),
          respond(RepositoryCatalogApi.list, async () => ({
            homeFolder: "/home/alex",
            repositories: [],
          })),
          respond(WorktreeLocationApi.read, async () => location),
          respond(WorktreeLocationApi.save, async ({ value }) => {
            location = value;
            return location;
          }),
          respond(EnvironmentFilesystemApi.listDirectory, async () => ({
            path: "/home/alex/trees",
            breadcrumbs: [],
            entries: [],
            truncated: false,
          })),
        ),
      },
    });
    const folder = page.getByRole("combobox", { name: "Worktree folder" });
    const choose = async (option: string) => {
      await folder.click();
      await page.getByRole("option", { name: option }).click();
    };
    const shown = (path: string) =>
      expect
        .element(page.getByText(path, { exact: true }).first())
        .toBeInTheDocument();
    await expect.element(folder).toHaveTextContent("Rebase folder");
    await shown("~/.rebase/worktrees");

    await choose("Next to project");
    await expect.element(folder).toHaveTextContent("Next to project");
    expect(location).toEqual({ _tag: "NextToProject" });

    await choose("Custom folder…");
    await page.getByRole("button", { name: "Choose trees" }).click();
    await expect.element(folder).toHaveTextContent("Custom folder");
    await shown("~/trees");
    expect(location).toEqual({ _tag: "Folder", path: "/home/alex/trees" });

    await choose("Custom folder…");
    await expect
      .element(page.getByRole("dialog", { name: "Worktree folder" }))
      .toBeVisible();
  });

  it("links to Git, Git LFS and the GitHub CLI and offers no GitHub switch until then", async () => {
    await render(<SourceControlSettings />, {
      environment: {
        requests: fakeRequests(
          respond(GitInstallationApi.read, () =>
            gitInstallation({ git: { _tag: "Missing", installer: null } }),
          ),
          respond(SourceControlApi.discover, async () =>
            sourceControlDiscovery({
              lfs: { _tag: "Missing" },
              github: { _tag: "Missing", kind: "github", enabled: true },
            }),
          ),
        ),
      },
    });

    await expect
      .element(page.getByRole("link", { name: "git-scm.com/downloads" }))
      .toHaveAttribute("href", "https://git-scm.com/downloads");
    await expect
      .element(page.getByRole("link", { name: "git-lfs.com" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "cli.github.com" }))
      .toBeVisible();
    await expect
      .element(page.getByRole("switch", { name: "Use GitHub" }))
      .not.toBeInTheDocument();
  });

  it("saves an Atlassian API token from the Bitbucket row and says inline why one was refused", async () => {
    let saved: BitbucketToken | null = null;
    const sent: unknown[] = [];
    await render(<SourceControlSettings />, {
      environment: {
        requests: fakeRequests(
          respond(SourceControlApi.discover, async () =>
            sourceControlDiscovery({
              bitbucket: {
                _tag: "Token",
                kind: "bitbucket",
                enabled: true,
                saved,
              },
            }),
          ),
          respond(SourceControlApi.saveBitbucketToken, async (input) => {
            sent.push(input);
            if (input.token === "wrong")
              throw rejected({
                _tag: "BitbucketTokenRejected",
                reason: "Invalid",
              });
            saved = {
              _tag: "ApiToken",
              email: "octo@example.com",
              account: "octo",
              missingScopes: ["read:workspace:bitbucket"],
            };
          }),
        ),
      },
    });
    const bitbucket = page.getByRole("switch", { name: "Use Bitbucket" });
    await page.getByRole("button", { name: "Bitbucket token" }).click();
    await expect.element(bitbucket).not.toBeInTheDocument();
    await page.getByRole("tab", { name: "API token" }).click();
    await page.getByRole("button", { name: "four read scopes" }).click();
    await expect
      .element(page.getByRole("list", { name: "Required scopes" }))
      .toHaveTextContent(
        "read:repository:bitbucketread:pullrequest:bitbucketread:user:bitbucketread:workspace:bitbucket",
      );
    await page
      .getByLabelText("Atlassian account email")
      .fill(" octo@example.com ");
    await page.getByRole("textbox", { name: "API token" }).fill("wrong");
    await page.getByRole("button", { name: "Save token" }).click();

    await expect
      .element(page.getByText("Bitbucket rejected this email or token."))
      .toBeVisible();

    await page.getByRole("textbox", { name: "API token" }).fill("api-token");
    await page.getByRole("button", { name: "Save token" }).click();

    await expect
      .element(
        page.getByRole("button", { name: "Show account on bitbucket.org" }),
      )
      .toBeVisible();
    await expect.element(bitbucket).toBeChecked();
    await expect
      .element(page.getByRole("textbox", { name: "API token" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("Missing scopes")).toBeVisible();
    await page.getByRole("button", { name: "Bitbucket token" }).click();
    await page.getByRole("button", { name: "four read scopes" }).click();
    await expect
      .element(page.getByRole("listitem", { name: /missing$/ }))
      .toHaveTextContent("read:workspace:bitbucket");
    expect(sent).toEqual([
      { _tag: "ApiToken", email: "octo@example.com", token: "wrong" },
      { _tag: "ApiToken", email: "octo@example.com", token: "api-token" },
    ]);
  });
});
