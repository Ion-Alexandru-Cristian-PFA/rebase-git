import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { RepositoryOperationsApi } from "#contracts/repository-operations/repository-operations.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import { catalogEntry } from "#tests-support/fixtures.ts";
import { render } from "#tests-support/render.tsx";
import { ProjectsSidebar } from "#web/features/project-navigation/projects-sidebar.tsx";

const ignored = () => undefined;

it("scrolls to the last project of a long collapsed list", async () => {
  const projects = Array.from({ length: 30 }, (_, index) =>
    catalogEntry({ id: `project-${index}`, name: `project-${index}` }),
  );
  const screen = await render(
    <div style={{ height: 400, width: 56 }}>
      <ProjectsSidebar
        closeRepository={ignored}
        collapse={ignored}
        expand={ignored}
        navigation={{
          openRepositories: projects,
          selectedRepositoryId: undefined,
          sidebarCollapsed: true,
          workspaceView: "repository",
        }}
        openProject={ignored}
        openRepositorySettings={ignored}
        openSettings={ignored}
        selectRepository={ignored}
      />
    </div>,
    {
      environment: {
        requests: fakeRequests(
          respond(RepositoryOperationsApi.paused, async () => []),
        ),
      },
    },
  );
  await expect
    .element(screen.getByRole("button", { name: "project-0" }))
    .toBeInViewport();

  await userEvent.wheel(screen.getByRole("button", { name: "project-0" }), {
    delta: { y: 4_000 },
  });

  await expect
    .element(screen.getByRole("button", { name: "project-29" }))
    .toBeInViewport();
});
