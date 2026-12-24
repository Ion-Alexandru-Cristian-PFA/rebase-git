import { describe, expect, it } from "vite-plus/test";
import type { RepositoryCatalogEntry } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { catalogEntry } from "#tests-support/fixtures.ts";
import {
  initialNavigation,
  reduceNavigation,
} from "#web/app/shell/use-navigation.ts";

const payments = catalogEntry({ id: "payments", name: "payments" });
const worker = catalogEntry({ id: "worker", name: "worker" });
const docs = catalogEntry({ id: "docs", name: "docs" });

describe("shell navigation", () => {
  it("opens a repository in place of its settings", () => {
    const settings = reduceNavigation(initialNavigation(), {
      type: "show-repository-settings",
      repositoryId: payments.id,
    });

    const opened = reduceNavigation(settings, {
      type: "open-repository",
      repository: payments,
    });

    expect(opened).toMatchObject({
      repositorySettingsId: undefined,
      projects: {
        openRepositoryIds: [payments.id],
        selectedRepositoryId: payments.id,
      },
      workspaceView: "repository",
    });
  });

  it("selects an open repository without adding it again", () => {
    const state = openAll(payments, worker);

    const selected = reduceNavigation(state, {
      type: "open-repository",
      repository: payments,
    });

    expect(selected).toMatchObject({
      projects: {
        openRepositoryIds: [payments.id, worker.id],
        selectedRepositoryId: payments.id,
      },
    });
  });

  it("shows Open project without clearing the selected repository", () => {
    const state = openAll(payments);

    const openProject = reduceNavigation(state, { type: "show-open-project" });

    expect(openProject).toMatchObject({
      projects: {
        openRepositoryIds: [payments.id],
        selectedRepositoryId: payments.id,
      },
      workspaceView: "open-project",
    });
  });

  it("closes the settings of a repository that leaves the sidebar", () => {
    const settings = reduceNavigation(openAll(payments), {
      type: "show-repository-settings",
      repositoryId: payments.id,
    });

    const closed = reduceNavigation(settings, {
      type: "close-repository",
      repositoryId: payments.id,
    });

    expect(closed).toMatchObject({
      repositorySettingsId: undefined,
      projects: { openRepositoryIds: [], selectedRepositoryId: undefined },
      workspaceView: "open-project",
    });
  });

  it("closes another repository without clearing the selection", () => {
    const closed = reduceNavigation(openAll(worker, payments), {
      type: "close-repository",
      repositoryId: worker.id,
    });

    expect(closed).toMatchObject({
      projects: {
        openRepositoryIds: [payments.id],
        selectedRepositoryId: payments.id,
      },
      workspaceView: "repository",
    });
  });

  it("shows the neighbor of the closed project and Open project only after the last one", () => {
    const closing = (id: string) =>
      ({ type: "close-repository", repositoryId: id }) as const;
    const state = reduceNavigation(openAll(payments, worker, docs), {
      type: "open-repository",
      repository: worker,
    });

    const next = reduceNavigation(state, closing(worker.id));
    expect(next).toMatchObject({
      projects: { selectedRepositoryId: docs.id },
      workspaceView: "repository",
    });
    const previous = reduceNavigation(next, closing(docs.id));
    expect(previous).toMatchObject({
      projects: { selectedRepositoryId: payments.id },
      workspaceView: "repository",
    });
    expect(reduceNavigation(previous, closing(payments.id))).toMatchObject({
      projects: { selectedRepositoryId: undefined },
      workspaceView: "open-project",
    });
  });

  it("puts a closed project back in its place and shows it unless another was chosen since", () => {
    const state = reduceNavigation(openAll(payments, worker, docs), {
      type: "open-repository",
      repository: worker,
    });
    const closed = reduceNavigation(state, {
      type: "close-repository",
      repositoryId: worker.id,
    });
    const undo = {
      type: "restore-repository",
      repositoryId: worker.id,
      index: 1,
      selected: true,
    } as const;

    expect(reduceNavigation(closed, undo).projects).toMatchObject({
      openRepositoryIds: [payments.id, worker.id, docs.id],
      selectedRepositoryId: worker.id,
    });
    const elsewhere = reduceNavigation(closed, {
      type: "open-repository",
      repository: payments,
    });
    expect(reduceNavigation(elsewhere, undo).projects).toMatchObject({
      openRepositoryIds: [payments.id, worker.id, docs.id],
      selectedRepositoryId: payments.id,
    });
  });

  it("moves a repository to the place of another one", () => {
    const moved = reduceNavigation(openAll(payments, worker, docs), {
      type: "move-repository",
      repositoryId: payments.id,
      targetId: docs.id,
    });

    expect(moved.projects.openRepositoryIds).toEqual([
      worker.id,
      docs.id,
      payments.id,
    ]);
  });

  it("returns to the main worktree when a visited place names none", () => {
    const inWorktree = reduceNavigation(openAll(payments), {
      type: "switch-worktree",
      repositoryId: payments.id,
      worktreePath: "/payments-topic",
    });

    const visited = reduceNavigation(inWorktree, {
      type: "visit",
      place: { repositoryId: payments.id },
    });

    expect(visited.projects.worktreePaths).toEqual({});
  });
});

function openAll(...repositories: readonly RepositoryCatalogEntry[]) {
  return repositories.reduce(
    (navigation, repository) =>
      reduceNavigation(navigation, { type: "open-repository", repository }),
    initialNavigation(),
  );
}
