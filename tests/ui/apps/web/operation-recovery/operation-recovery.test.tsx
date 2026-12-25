import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  type RepositoryOperation,
  RepositoryOperationsApi,
} from "#contracts/repository-operations/repository-operations.contract.ts";
import { fakeRequests, respond } from "#tests-support/fake-requests.ts";
import {
  conflictedRebase,
  repositoryOperation,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import {
  render,
  testChanges,
  testEnvironment,
} from "#tests-support/render.tsx";
import {
  TestPanel,
  TestWorkspacePanel,
} from "#tests-support/workspace-panel.tsx";
import { OperationRecoveryNotice } from "#web/features/operation-recovery/operation-recovery-toast.tsx";
import { EnvironmentProvider } from "#web/platform/query/environment-context.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const notice = page.getByRole("region", { name: "Git operation" });

it("shows a paused operation only while the connection is lost", async () => {
  const f = await fixture(conflictedRebase());
  await expect.poll(() => f.read).toHaveBeenCalled();
  await expect.element(notice).not.toBeInTheDocument();

  await f.connect(false);
  await expect
    .element(notice.getByRole("heading", { name: "Rebase · Connection lost" }))
    .toBeVisible();
  await expect
    .element(notice.getByRole("button", { name: "Abort…" }))
    .toBeDisabled();

  await f.connect(true);
  await expect.element(notice).not.toBeInTheDocument();
});

it("lets you check an unknown operation again until it is gone", async () => {
  const f = await fixture(
    repositoryOperation({ kind: "unknown", phase: "blocked" }),
  );
  await expect
    .element(
      notice.getByRole("heading", { name: "Unknown Git operation · Paused" }),
    )
    .toBeVisible();

  f.set(repositoryOperation({ revision: "finished" }));
  await notice.getByRole("button", { name: "Check again" }).click();

  await expect.element(notice).not.toBeInTheDocument();
});

it("counts the conflicts of an unknown operation and opens them", async () => {
  await fixture(
    repositoryOperation({
      kind: "unknown",
      phase: "blocked",
      unresolvedPaths: ["a.txt", "b.txt"],
    }),
  );
  await expect
    .element(
      notice.getByRole("heading", {
        name: "Unknown Git operation · 2 files with conflicts",
      }),
    )
    .toBeVisible();

  await notice.getByRole("button", { name: "Review conflicts" }).click();

  await expect.element(page.getByText("Conflicted files")).toBeVisible();
});

async function fixture(initial: RepositoryOperation) {
  let current = initial;
  const { publish, queryClient } = testChanges();
  const read = vi.fn(() => current);
  const requests = fakeRequests(respond(RepositoryOperationsApi.read, read));
  const scope = repositoryScope({ repositoryId: "repo" });
  const tree = (connected: boolean) => (
    <EnvironmentProvider
      environment={testEnvironment({
        environmentId: "environment",
        requests,
        connected,
      })}
    >
      <RepositoryScopeProvider scope={{ ...scope, connected }}>
        <TestWorkspacePanel>
          <OperationRecoveryNotice repositoryName="catalog-api" />
          <TestPanel contents={{ changes: "Conflicted files" }} />
        </TestWorkspacePanel>
      </RepositoryScopeProvider>
    </EnvironmentProvider>
  );
  const view = await render(tree(true), { queryClient });
  return {
    read,
    set: (next: RepositoryOperation) => {
      current = next;
    },
    connect: (connected: boolean) => {
      if (connected) publish();
      return view.rerender(tree(connected));
    },
  };
}
