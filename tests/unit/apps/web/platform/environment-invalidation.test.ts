import { focusManager, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import {
  createEnvironmentInvalidation,
  invalidatedByChange,
} from "#web/platform/query/environment-invalidation.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";

const refs = { changes: "refs", repositoryId: "one" } as const;
const index = { changes: "index", repositoryId: "one" } as const;
const worktree = { changes: "worktree", repositoryId: "one" } as const;

describe("environment change invalidation", () => {
  it("refreshes ref and index queries of the changed repositories on ref changes", () => {
    expect(invalidatedByChange(refs, ["one"], "Refs")).toBe(true);
    expect(invalidatedByChange(index, ["one"], "Refs")).toBe(true);
    expect(invalidatedByChange(refs, ["two"], "Refs")).toBe(false);
  });

  it("refreshes only index queries on index changes", () => {
    expect(invalidatedByChange(index, ["one"], "Index")).toBe(true);
    expect(invalidatedByChange(refs, ["one"], "Index")).toBe(false);
  });

  it("refreshes only worktree queries when files are edited", () => {
    expect(invalidatedByChange(worktree, ["one"], "Worktree")).toBe(true);
    expect(invalidatedByChange(index, ["one"], "Worktree")).toBe(false);
    expect(invalidatedByChange(worktree, ["one"], "Index")).toBe(true);
    expect(invalidatedByChange(worktree, ["one"], "Refs")).toBe(true);
  });

  it("treats a change without repositories or kind as a change to everything it watches", () => {
    expect(invalidatedByChange(refs)).toBe(true);
    expect(invalidatedByChange({ changes: "refs", repositoryId: null })).toBe(
      true,
    );
    expect(invalidatedByChange({ changes: "none", repositoryId: "one" })).toBe(
      false,
    );
    expect(invalidatedByChange(undefined)).toBe(false);
  });

  it("keeps installation progress away from every other query", () => {
    const installation = {
      changes: "git-installation",
      repositoryId: null,
    } as const;
    expect(
      invalidatedByChange(installation, undefined, "GitInstallation"),
    ).toBe(true);
    expect(invalidatedByChange(refs, undefined, "GitInstallation")).toBe(false);
    expect(invalidatedByChange(installation, undefined, "Terminals")).toBe(
      false,
    );
    expect(invalidatedByChange(installation, ["one"], "Refs")).toBe(false);
    expect(invalidatedByChange(installation)).toBe(true);
  });

  it("reads once more after the read in flight when changes arrive during it", async () => {
    const queryClient = createEnvironmentQueryClient();
    const responses: Array<(branches: readonly string[]) => void> = [];
    const read = vi.fn(
      () =>
        new Promise<readonly string[]>((resolve) => {
          responses.push(resolve);
        }),
    );
    const invalidation = createEnvironmentInvalidation(queryClient);
    const observer = new QueryObserver(queryClient, {
      queryKey: ["repository-refs", "one"],
      queryFn: read,
      meta: refs,
    });
    const change = () => invalidation.changed(["one"], "Refs");
    const stopObserving = observer.subscribe(() => {});
    await expect.poll(() => read).toHaveBeenCalledOnce();
    responses[0]?.(["main"]);
    await expect.poll(() => observer.getCurrentResult().data).toEqual(["main"]);

    change();
    await expect.poll(() => read).toHaveBeenCalledTimes(2);
    for (let burst = 0; burst < 20; burst += 1) change();
    expect(read).toHaveBeenCalledTimes(2);
    responses[1]?.(["main", "stale"]);
    await expect.poll(() => read).toHaveBeenCalledTimes(3);
    responses[2]?.(["main", "feature"]);
    await expect
      .poll(() => observer.getCurrentResult().data)
      .toEqual(["main", "feature"]);

    expect(read).toHaveBeenCalledTimes(3);
    stopObserving();
  });

  it("reads a focus-scoped query once more when the window regains focus during its read", async () => {
    const queryClient = createEnvironmentQueryClient();
    const responses: Array<(result: string) => void> = [];
    const read = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          responses.push(resolve);
        }),
    );
    const invalidation = createEnvironmentInvalidation(queryClient);
    const observer = new QueryObserver(queryClient, {
      queryKey: ["signature", "one"],
      queryFn: read,
      meta: { changes: "focus", repositoryId: "one" },
    });
    const stopObserving = observer.subscribe(() => {});
    onTestFinished(() => {
      stopObserving();
      invalidation.close();
      focusManager.setFocused(undefined);
    });
    await expect.poll(() => read).toHaveBeenCalledOnce();

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    expect(read).toHaveBeenCalledOnce();
    responses[0]?.("trusted");
    await expect.poll(() => read).toHaveBeenCalledTimes(2);
    responses[1]?.("revoked");

    await expect.poll(() => observer.getCurrentResult().data).toBe("revoked");
    expect(read).toHaveBeenCalledTimes(2);
  });
});
