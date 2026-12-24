import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { EnvironmentFilesystemApi } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import { repositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  type LocateRepository,
  RepositoryCatalogApi,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { RepositoryRefsApi } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  fakeRequests,
  rejected,
  respond,
} from "#tests-support/fake-requests.ts";
import {
  catalogEntry,
  commitId,
  remoteCommitId,
  remoteSyncRefs,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { RepositoryFolder } from "#web/features/repository-catalog/repository-folder.tsx";

describe("missing repository folder", () => {
  it("points the project at the folder the user finds and shows it again", async () => {
    const photos = catalogEntry({ name: "photos", path: "/code/photos" });
    const { queryClient, publish } = testChanges();
    const located: LocateRepository[] = [];
    let moved = false;
    await render(
      <RepositoryFolder onRemoved={() => {}} repositoryId={photos.id}>
        <p>Commit history</p>
      </RepositoryFolder>,
      {
        queryClient,
        environment: {
          requests: fakeRequests(
            respond(RepositoryCatalogApi.list, () => ({
              repositories: [photos],
            })),
            respond(RepositoryRefsApi.read, () => {
              if (moved)
                throw rejected(repositoryRejected("FolderMissing", "Gone."));
              return remoteSyncRefs("main");
            }),
            respond(EnvironmentFilesystemApi.listDirectory, () => ({
              path: "/code/archive",
              breadcrumbs: [],
              entries: [],
              truncated: false,
            })),
            respond(RepositoryCatalogApi.locate, (input) => {
              located.push(input);
              if (located.length === 1)
                throw rejected({
                  _tag: "RepositoryPathRejected",
                  reason: "DifferentRepository",
                });
              moved = false;
              publish([photos.id], "Refs");
              return { ...photos, name: "archive", path: input.path };
            }),
          ),
        },
      },
    );
    await expect.element(page.getByText("Commit history")).toBeVisible();
    moved = true;
    publish([photos.id], "Refs");
    await expect
      .element(
        page.getByRole("heading", { name: "photos is no longer at this path" }),
      )
      .toBeVisible();
    const locate = async () => {
      await page.getByRole("button", { name: "Locate folder" }).click();
      await page.getByRole("button", { name: "Choose archive" }).click();
    };

    await locate();
    await expect
      .element(page.getByText("This folder holds a different repository."))
      .toBeVisible();
    await locate();

    await expect.element(page.getByText("Commit history")).toBeVisible();
    expect(located.at(-1)).toEqual({
      repositoryId: photos.id,
      path: "/code/archive",
      knownCommits: [commitId, remoteCommitId],
    });
  });
});
