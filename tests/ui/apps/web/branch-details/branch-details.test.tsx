import { beforeEach, describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import {
  branchDetails,
  type FakeBranch,
  fakeBranchDetails,
} from "#tests-support/branch-details.ts";
import { BranchesSidebarFixture } from "#tests-support/branches-sidebar-fixture.tsx";
import { fakeRequests, idleOperation } from "#tests-support/fake-requests.ts";
import {
  mainPath,
  pullRequest,
  repositoryId,
  repositoryScope,
} from "#tests-support/fixtures.ts";
import { render, testChanges } from "#tests-support/render.tsx";
import { ExperimentalSettings } from "#web/features/experiments/experiments.tsx";
import type { PullRequests } from "#web/features/pull-requests/pull-requests.tsx";
import { RepositoryScopeProvider } from "#web/platform/query/repository-scope.tsx";

const featurePath = `${mainPath}-worktrees/new-look`;

describe("detailed branches", () => {
  beforeEach(() => localStorage.clear());

  it("offers the view only while the experiment is on", async () => {
    const { screen, branch, experiment } = await renderDetails({ on: false });
    const treeOnly = screen.getByRole("button", { name: "Tree view" });
    await expect.element(treeOnly).toBeVisible();

    await experiment.click();
    await expect
      .element(screen.getByRole("switch", { name: "Branch groups" }))
      .not.toBeChecked();
    await chooseView(screen, "Details");
    await expect.element(treeOnly).not.toBeInTheDocument();
    await expect.element(branch("grouped")).toHaveAttribute("aria-level", "2");
    await expect.element(screen.getByText("new-look")).toBeVisible();

    await experiment.click();
    await expect.element(treeOnly).toBeVisible();
    await expect.element(screen.getByText("new-look")).not.toBeInTheDocument();
  });

  it("offers the view in a repository with a single branch", async () => {
    const { screen } = await renderDetails({
      branches: [branchDetails("main")],
    });
    await expect
      .element(screen.getByPlaceholder("Filter"))
      .not.toBeInTheDocument();
  });

  it("shows the prefix, changes, checks, worktree and commits of a branch", async () => {
    const { screen } = await renderDetails();
    const row = (label: string) => screen.getByRole("img", { name: label });
    await expect
      .element(screen.getByText("feature", { exact: true }))
      .toBeVisible();
    await expect.element(row("1 uncommitted change")).toHaveTextContent("1");
    await expect.element(row("4 uncommitted changes")).toHaveTextContent("4");
    await expect.element(row("Checks failing")).toBeVisible();
    await expect.element(screen.getByText("new-look")).toBeVisible();
    await expect.element(row("3 commits to pull")).toHaveTextContent("3");
    await expect.element(row("2 commits to push")).toHaveTextContent("2");
  });

  it("moves a branch, but never the trunk, by dropping it among grouped or loose branches", async () => {
    const { branch, grouped, screen } = await renderDetails();
    const group = screen.getByRole("treeitem", { name: /^Look, group/ });

    await branch("main").click();
    await branch("alone").click({ modifiers: ["ControlOrMeta"] });
    await userEvent.dragAndDrop(branch("alone"), group);
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "3");
    await userEvent.dragAndDrop(branch("alone"), branch("other"));
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "2");
    await userEvent.dragAndDrop(branch("other"), branch("grouped"));
    await expect.element(branch("other")).toHaveAttribute("aria-level", "3");
    await userEvent.dragAndDrop(branch("other"), group);

    expect(grouped.mock.calls.map(([moved]) => moved)).toEqual([
      { names: ["alone"], group: "Look" },
      { names: ["alone"], group: null },
      { names: ["other"], group: "Look" },
    ]);
  });

  it("orders groups by dragging them or from their menu", async () => {
    const { screen } = await renderDetails();
    const group = (name: string) =>
      screen.getByRole("treeitem", { name: `${name}, group of 1` });
    const top = (name: string) =>
      group(name).element().getBoundingClientRect().top;
    const lookAboveSpeed = () => expect.poll(() => top("Look") < top("Speed"));
    await lookAboveSpeed().toBe(true);

    await userEvent.dragAndDrop(group("Speed"), group("Look"));
    await lookAboveSpeed().toBe(false);
    await userEvent.dragAndDrop(
      group("Speed"),
      screen.getByRole("treeitem", { name: /^grouped/ }),
    );
    await lookAboveSpeed().toBe(true);

    await group("Look").click({ button: "right" });
    await expect
      .element(screen.getByRole("menuitem", { name: "Move up" }))
      .not.toBeInTheDocument();
    await screen.getByRole("menuitem", { name: "Move down" }).click();
    await lookAboveSpeed().toBe(false);
  });

  it("makes a group from the selected branches, renames it and takes it apart", async () => {
    const { branch, screen } = await renderDetails();
    await branch("alone").click();
    await branch("other").click({ modifiers: ["ControlOrMeta"] });
    await branch("other").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Move to group" }).click();
    await screen.getByRole("menuitem", { name: "New group…" }).click();
    await screen.getByRole("textbox", { name: "Group name" }).fill("New");
    await userEvent.keyboard("{Enter}");
    const group = (name: string) =>
      screen.getByRole("treeitem", { name: `${name}, group of 2` });
    await expect.element(group("New")).toBeVisible();

    await group("New").hover();
    await screen.getByRole("button", { name: "Actions for New" }).click();
    await screen.getByRole("menuitem", { name: "Rename…" }).click();
    await screen.getByRole("textbox", { name: "Rename New" }).fill("Fast");
    await userEvent.keyboard("{Enter}");
    await expect.element(group("Fast")).toBeVisible();

    await group("Fast").click({ button: "right" });
    await screen.getByRole("menuitem", { name: "Ungroup" }).click();
    await expect.element(group("Fast")).not.toBeInTheDocument();
    await expect.element(branch("alone")).toHaveAttribute("aria-level", "2");
  });
});

const manyBranches = [
  branchDetails("main"),
  branchDetails("feature/look", {
    createdAt: 5,
    ref: {
      worktreePath: featurePath,
      upstream: {
        name: "origin/feature/look",
        ahead: 2,
        behind: 3,
        gone: false,
      },
    },
  }),
  branchDetails("alone", { createdAt: 4 }),
  branchDetails("other", { createdAt: 3 }),
  branchDetails("grouped", { createdAt: 2, group: "Look" }),
  branchDetails("slow", { createdAt: 1, group: "Speed" }),
];

async function renderDetails({
  branches = manyBranches,
  on = true,
}: {
  readonly branches?: readonly FakeBranch[];
  readonly on?: boolean;
} = {}) {
  const changes = testChanges();
  const { grouped, routes } = fakeBranchDetails(
    branches,
    () => changes.publish([repositoryId], "Refs"),
    [{ path: featurePath, staged: 1, unstaged: 3 }],
  );
  const screen = await render(
    <RepositoryScopeProvider
      scope={repositoryScope({ repositoryId, worktreePath: mainPath })}
    >
      <ExperimentalSettings />
      <div style={{ height: 480, width: 320 }}>
        <BranchesSidebarFixture pullRequests={pullRequests} />
      </div>
    </RepositoryScopeProvider>,
    {
      environment: {
        environmentId: crypto.randomUUID(),
        requests: fakeRequests(idleOperation, ...routes),
      },
      notifications: { currentRepositoryId: repositoryId },
      queryClient: changes.queryClient,
    },
  );
  const experiment = screen.getByRole("switch", { name: "Detailed branches" });
  if (on) {
    await experiment.click();
    await screen.getByRole("switch", { name: "Branch groups" }).click();
    await chooseView(screen, "Details");
  }
  return {
    grouped,
    branch: (name: string) =>
      screen.getByRole("treeitem", { name: new RegExp(`^${name}(,|$)`) }),
    experiment,
    screen,
  };
}

const pullRequests: PullRequests = {
  kind: "PullRequest",
  actionsFor: () => [],
  forBranch: (branch) =>
    branch === "feature/look" ? [pullRequest(1057, { checks: "Failing" })] : [],
};

async function chooseView(
  screen: Awaited<ReturnType<typeof render>>,
  name: string,
) {
  await screen.getByRole("button", { name: /^Branch view/ }).click();
  await screen.getByRole("menuitemradio", { name }).click();
  await expect
    .element(screen.getByRole("button", { name: `Branch view: ${name}` }))
    .toBeVisible();
}
