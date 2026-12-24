import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import {
  type GitIdentity,
  GitIdentityApi,
  type RepositoryIdentity,
} from "#contracts/git-identity/git-identity.contract.ts";
import {
  type FakeRoute,
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import { render } from "#tests-support/render.tsx";
import { SettingsSection } from "#web/components/ui/settings-layout.tsx";
import {
  RepositoryIdentityRow,
  ServerIdentityRow,
} from "#web/features/git-identity/git-identity.tsx";

const repositoryId = "00000000-0000-4000-8000-000000000042";

describe("Git identity", () => {
  it("opens the Git row when no name and email are set and saves each one on leaving it", async () => {
    let identity: GitIdentity = {};
    await renderServerIdentity(
      respond(GitIdentityApi.read, async () => identity),
      respond(GitIdentityApi.save, async ({ value }) => {
        identity = value;
        return identity;
      }),
    );
    await expect.element(page.getByText("Identity missing")).toBeVisible();

    await page.getByRole("textbox", { name: "Name" }).fill("Ada Lovelace");
    await page.getByRole("textbox", { name: "Email" }).fill("ada@example.com");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("button", { name: "Show identity" }))
      .toBeVisible();
    expect(identity).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
  });

  it("keeps the typed name and says why it could not be saved", async () => {
    await renderServerIdentity(
      respond(GitIdentityApi.read, async () => ({})),
      respond(GitIdentityApi.save, async () => {
        throw rejected({
          _tag: "SettingFailed" as const,
          detail: "error: could not lock config file /home/ada/.gitconfig",
        });
      }),
    );

    await page.getByRole("textbox", { name: "Name" }).fill("Ada Lovelace");
    await userEvent.tab();

    await expect
      .element(
        page.getByText("Could not lock config file /home/ada/.gitconfig."),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Name" }))
      .toHaveValue("Ada Lovelace");
  });

  it("refuses a wrong email and shows a wrong saved one unhidden", async () => {
    const saved: unknown[] = [];
    await renderServerIdentity(
      respond(GitIdentityApi.read, async () => ({
        name: "Ada Lovelace",
        email: "ada.example.com",
      })),
      respond(GitIdentityApi.save, async ({ value }) => {
        saved.push(value);
        return value;
      }),
    );

    await expect.element(page.getByText("Check the email")).toBeVisible();
    await expect
      .element(page.getByText("Ada Lovelace <ada.example.com>"))
      .toBeVisible();
    await page.getByRole("button", { name: "Git identity" }).click();
    await page.getByRole("textbox", { name: "Email" }).fill("ada");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Enter an email address, like you@example.com.");
    expect(saved).toEqual([]);
  });

  it("shows the inherited identity in a repository and removes its override", async () => {
    let identity: RepositoryIdentity = {
      local: { email: "ada@repo.example" },
      inherited: { name: "Ada Lovelace", email: "ada@example.com" },
    };
    const saved: unknown[] = [];
    await render(
      <SettingsSection title="Git">
        <RepositoryIdentityRow repositoryId={repositoryId} />
      </SettingsSection>,
      {
        environment: {
          requests: fakeRequests(
            respond(GitIdentityApi.readRepository, async () => identity),
            respond(GitIdentityApi.saveRepository, async (input) => {
              saved.push(input);
              identity = { ...identity, local: input.value ?? {} };
              return identity;
            }),
          ),
        },
      },
    );
    await expect
      .element(page.getByText("· set for this project"))
      .toBeVisible();

    await page.getByRole("button", { name: "Project identity" }).click();
    await expect
      .element(page.getByRole("textbox", { name: "Name" }))
      .toHaveAttribute("placeholder", "Ada Lovelace");
    await page.getByRole("button", { name: "Remove override" }).click();

    await expect
      .element(page.getByText("· set for this project"))
      .not.toBeInTheDocument();
    expect(saved).toEqual([{ repositoryId, value: {} }]);
  });

  it("opens the repository identity when it blanks the inherited name", async () => {
    await render(
      <SettingsSection title="Git">
        <RepositoryIdentityRow repositoryId={repositoryId} />
      </SettingsSection>,
      {
        environment: {
          requests: fakeRequests(
            respond(GitIdentityApi.readRepository, async () => ({
              local: { name: "" },
              inherited: { name: "Ada Lovelace", email: "ada@example.com" },
            })),
          ),
        },
      },
    );

    await expect
      .element(page.getByText("This project sets a blank name."))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Remove override" }))
      .toBeEnabled();
  });
});

function renderServerIdentity(...routes: readonly FakeRoute[]) {
  return render(
    <SettingsSection title="Git">
      <ServerIdentityRow icon={null} version="git version 2.55.0" />
    </SettingsSection>,
    { environment: { requests: fakeRequests(...routes) } },
  );
}
