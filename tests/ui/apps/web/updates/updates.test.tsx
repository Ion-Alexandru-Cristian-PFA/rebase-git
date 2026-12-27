import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { CliUpdatesApi } from "#contracts/cli-updates/cli-updates.contract.ts";
import { GitInstallationApi } from "#contracts/git-installation/git-installation.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { SourceControlApi } from "#contracts/source-control/source-control.contract.ts";
import { TerminalsApi } from "#contracts/terminal/terminal.contract.ts";
import {
  cliUpdate,
  type FakeRoute,
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import { gitInstallation } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { OpenProjectScreen } from "#web/features/open-project/open-project-screen.tsx";
import { UpdateButton } from "#web/features/updates/update-button.tsx";

const updateButton = (
  <UpdateButton
    desktopUpdates={undefined}
    openingProject={false}
    productVersion="0.0.9"
  />
);
const passwordFor = { user: "alex", machine: "foundation" };

describe("installing Git", () => {
  it("asks again after a wrong password, then unlocks the project choices", async () => {
    let installation = gitInstallation({
      git: { _tag: "Missing", installer: { passwordFor, source: null } },
    });
    await renderOpenProject(
      respond(GitInstallationApi.read, () => installation),
      respond(GitInstallationApi.install, ({ password }) => {
        if (password !== "right")
          throw rejected({
            _tag: "GitInstallRejected",
            reason: "WrongPassword",
            detail: "",
          });
        installation = gitInstallation({});
        return installation;
      }),
    );
    const password = page.getByLabelText("Password for alex on foundation");
    await expect.element(page.getByText("Git isn't installed")).toBeVisible();
    const clone = page.getByRole("button", { name: "Clone a repository" });
    expect(clone.element().closest("[inert]")).not.toBeNull();

    await page.getByRole("button", { name: "Install Git" }).click();
    await password.fill("wrong");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByText("Incorrect password. Try again."))
      .toBeVisible();
    await expect.element(password).toHaveValue("");
    await password.fill("right");
    await userEvent.keyboard("{Enter}");

    await expect.poll(() => clone.element().closest("[inert]")).toBeNull();
    await expect
      .element(page.getByRole("searchbox", { name: "Search repositories" }))
      .toHaveFocus();
    await expect
      .element(page.getByText("Git installed"))
      .not.toBeInTheDocument();
  });

  it("points to the Git website when Rebase can't install it", async () => {
    await renderOpenProject(
      respond(GitInstallationApi.read, () =>
        gitInstallation({
          git: { _tag: "Outdated", version: "2.25.1", installer: null },
        }),
      ),
    );

    await expect.element(page.getByText("Git 2.25.1 is too old")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "git-scm.com" }))
      .toBeVisible();
    expect(page.getByRole("button", { name: /Git$/ }).elements()).toHaveLength(
      0,
    );
  });

  it("shows an install started in another window", async () => {
    await renderOpenProject(
      respond(GitInstallationApi.read, () =>
        gitInstallation({
          git: {
            _tag: "Missing",
            installer: { passwordFor: null, source: null },
          },
          progress: { stage: "Downloading", percent: 40 },
        }),
      ),
    );

    await expect
      .element(page.getByRole("progressbar", { name: "Downloading Git" }))
      .toHaveAttribute("aria-valuenow", "40");
  });
});

it("asks for a password only once the update turns out to need one", async () => {
  let installation = gitInstallation({
    git: { _tag: "Ready", version: "2.51.0" },
    update: {
      version: "2.56.1",
      installer: { passwordFor: null, source: null },
    },
  });
  await render(updateButton, {
    environment: {
      requests: fakeRequests(
        cliUpdate(),
        respond(GitInstallationApi.read, () => installation),
        respond(GitInstallationApi.install, ({ password }) => {
          if (password === null) {
            installation = gitInstallation({
              git: { _tag: "Ready", version: "2.51.0" },
              update: {
                version: "2.56.1",
                installer: { passwordFor, source: null },
              },
            });
            throw rejected({
              _tag: "GitInstallRejected",
              reason: "PasswordNeeded",
              detail: "",
            });
          }
          installation = gitInstallation({});
          return installation;
        }),
      ),
    },
  });
  const update = page.getByRole("button", { name: "Update Git" });

  await update.click();
  const dialog = page.getByRole("dialog", { name: "Update Git" });
  await expect.element(dialog).toMatchTextContent(/2\.51\.0.*2\.56\.1/);
  await dialog.getByRole("button", { name: "Update Git" }).click();
  const password = page.getByLabelText("Password for alex on foundation");
  await expect.element(password).toHaveFocus();
  expect(page.getByRole("alert").elements()).toHaveLength(0);
  await password.fill("right");
  await userEvent.keyboard("{Enter}");

  await expect
    .element(page.getByRole("progressbar", { name: "Git installed" }))
    .toBeVisible();
  await expect.element(page.getByRole("progressbar")).not.toBeInTheDocument();
  await expect.element(update).not.toBeInTheDocument();
});

it("updates Git and then Rebase from one button", async () => {
  const updated: string[] = [];
  let installation = gitInstallation({
    update: {
      version: "2.57.0",
      installer: { passwordFor: null, source: null },
    },
  });
  await render(updateButton, {
    environment: {
      requests: fakeRequests(
        respond(TerminalsApi.busy, () => true),
        respond(GitInstallationApi.read, () => installation),
        respond(GitInstallationApi.install, () => {
          updated.push("Git");
          installation = gitInstallation({});
          return installation;
        }),
        respond(CliUpdatesApi.read, () => ({
          version: "0.0.10",
          restartable: true,
          progress: null,
        })),
        respond(CliUpdatesApi.install, ({ version }) => {
          updated.push(`Rebase ${version}`);
          return new Promise(() => {});
        }),
      ),
    },
  });

  await page.getByRole("button", { name: "Update Git and Rebase" }).click();
  const dialog = page.getByRole("dialog", { name: "Update Git and Rebase" });
  await expect.element(dialog).toMatchTextContent(/0\.0\.9.*0\.0\.10/);
  await expect
    .element(page.getByText("Restarting will stop the running terminal job."))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Update and restart" }).click();

  await expect
    .element(page.getByRole("progressbar", { name: "Downloading Rebase" }))
    .toBeVisible();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(updated).toEqual(["Git", "Rebase 0.0.10"]);
});

it("leaves Rebase alone when only a missing Git was confirmed", async () => {
  let installation = gitInstallation({
    git: { _tag: "Missing", installer: { passwordFor: null, source: null } },
  });
  await render(updateButton, {
    environment: {
      requests: fakeRequests(
        respond(GitInstallationApi.read, () => installation),
        respond(GitInstallationApi.install, () => {
          installation = gitInstallation({});
          return installation;
        }),
        respond(CliUpdatesApi.read, () => ({
          version: "0.0.10",
          restartable: true,
          progress: null,
        })),
      ),
    },
  });

  await page.getByRole("button", { name: "Install Git" }).click();

  await expect
    .element(page.getByRole("progressbar", { name: "Git installed" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Update Rebase" }))
    .toBeVisible();
});

function renderOpenProject(...routes: readonly FakeRoute[]) {
  return render(
    <OpenProjectScreen
      onOpenRepository={() => {}}
      onOpenSettings={() => {}}
      onRepositoryRemembered={() => {}}
    />,
    {
      environment: {
        requests: fakeRequests(
          ...routes,
          respond(RepositoryCatalogApi.list, () => ({
            homeFolder: "/home/alex",
            repositories: [],
          })),
          respond(SourceControlApi.cloneable, () => []),
        ),
      },
    },
  );
}
