import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import { catalogEntry, repositoryRefs } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { RepositoryDetailsSettings } from "#web/features/repository-settings/repository-details-settings.tsx";
import { RepositorySettingsPage } from "#web/features/repository-settings/repository-settings-page.tsx";
import {
  createEnvironmentQueryClient,
  environmentQueryKey,
} from "#web/platform/query/environment-query.ts";

describe("repository details settings", () => {
  it("shows a failed copy as a notification", async () => {
    await render(
      <RepositoryDetailsSettings
        path="/repo"
        connected
        repositoryId={catalogEntry().id}
        copyPath={async () => {
          throw new Error("Clipboard unavailable");
        }}
        reveal={undefined}
        onRemoved={() => {}}
      />,
    );

    await page.getByRole("button", { name: "Copy path" }).click();

    await expect
      .element(page.getByText("Couldn't copy the path"))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Copy path" }))
      .toBeEnabled();
  });

  it("names the project and its folder before removing it and forgets its stored refs", async () => {
    const queryClient = createEnvironmentQueryClient();
    const repository = catalogEntry({
      name: "atlas",
      path: "/home/alex/clients/atlas",
    });
    const environmentId = crypto.randomUUID();
    const refsKey = environmentQueryKey(
      environmentId,
      repository.id,
      RepositoryRefsApi.read,
      { repositoryId: repository.id },
    );
    queryClient
      .getQueryCache()
      .build(queryClient, {
        queryKey: refsKey,
        meta: { changes: "refs", repositoryId: repository.id },
      })
      .setData(repositoryRefs());
    const onRemoved = vi.fn();
    const screen = await render(
      <RepositorySettingsPage
        history={undefined}
        onClose={() => undefined}
        onRemoved={onRemoved}
        repositoryId={repository.id}
        reveal={undefined}
      />,
      {
        queryClient,
        environment: {
          environmentId,
          requests: fakeRequests(
            respond(RepositoryCatalogApi.list, () => ({
              homeFolder: "/home/alex",
              repositories: [repository],
            })),
            respond(RepositoryCatalogApi.remove, ({ repositoryId }) => ({
              repositoryId,
            })),
          ),
        },
      },
    );

    await screen.getByRole("button", { name: "Remove project" }).click();
    const question = page.getByRole("alertdialog", {
      name: "Remove atlas from Rebase?",
    });
    await expect
      .element(question)
      .toMatchTextContent("The files in ~/clients/atlas stay on disk.");
    await question.getByRole("button", { name: "Remove project" }).click();

    await expect.poll(() => onRemoved).toHaveBeenCalledOnce();
    expect(queryClient.getQueryData(refsKey)).toBeUndefined();
  });
});
