import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "#tests-support/render.tsx";
import {
  CommitRefLabels,
  GraphRefAppearance,
} from "#web/features/commit-graph/components/commit-ref-labels.tsx";

afterEach(() => vi.restoreAllMocks());

describe("commit reference pills", () => {
  it("copies the full branch name on keyboard activation and preserves pill width", async () => {
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const screen = await render(
      <GraphRefAppearance
        colors={new Map([["origin/feature/cache", "#2DD4BF"]])}
        remoteProviders={[{ remote: "origin", provider: "github" }]}
      >
        <CommitRefLabels
          labels={[
            { name: "origin/feature/cache", oid: "a", type: "remote-branch" },
          ]}
        />
      </GraphRefAppearance>,
    );
    const pill = screen.getByRole("button", {
      name: "Copy origin/feature/cache",
    });
    expect(pill.element().textContent).toBe("origin/feature/cache");
    expect(pill.element().querySelector("svg")).not.toBeNull();
    await document.fonts.ready;
    const width = pill.element().getBoundingClientRect().width;
    pill.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => copy).toHaveBeenCalledWith("origin/feature/cache");
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Copied origin/feature/cache");
    expect(pill.element().getBoundingClientRect().width).toBe(width);
    await expect.element(screen.getByRole("status")).toHaveTextContent("");
  });

  it("marks a local branch with every remote that has it on the same commit", async () => {
    const screen = await render(
      <CommitRefLabels
        labels={[
          { name: "main", oid: "a", type: "branch" },
          { name: "topic", oid: "a", type: "branch" },
          { name: "origin/main", oid: "a", type: "remote-branch" },
          { name: "fork/main", oid: "a", type: "remote-branch" },
          { name: "origin/feature/cache", oid: "a", type: "remote-branch" },
        ]}
      />,
    );
    const pill = (name: string) =>
      screen.getByRole("button", { name: `Copy ${name}`, exact: true });
    await expect.element(pill("origin/feature/cache")).toBeVisible();
    await expect.element(pill("origin/main")).not.toBeInTheDocument();
    await expect.element(pill("fork/main")).not.toBeInTheDocument();
    expect(pill("main").element().querySelectorAll("svg")).toHaveLength(2);
    expect(pill("topic").element().querySelectorAll("svg")).toHaveLength(0);
  });

  it("reports a failed clipboard write in a notification", async () => {
    vi.spyOn(document, "execCommand").mockReturnValue(false);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new Error("Unavailable"),
    );
    const screen = await render(
      <CommitRefLabels
        labels={[{ name: "feature/cache", oid: "a", type: "branch" }]}
      />,
    );
    await screen.getByRole("button", { name: "Copy feature/cache" }).click();
    await expect
      .element(screen.getByText("Couldn't copy to the clipboard"))
      .toBeVisible();
  });

  it("falls back to selection copying after an async clipboard rejection", async () => {
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new Error("Denied"),
    );
    const fallback = vi
      .spyOn(document, "execCommand")
      .mockImplementation(() => {
        const field = document.activeElement;
        expect(field).toBeInstanceOf(HTMLTextAreaElement);
        expect((field as HTMLTextAreaElement).value).toBe("origin/main");
        return true;
      });
    const screen = await render(
      <CommitRefLabels
        labels={[{ name: "origin/main", oid: "a", type: "remote-branch" }]}
      />,
    );
    const pill = screen.getByRole("button", { name: "Copy origin/main" });
    pill.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent("Copied origin/main");
    expect(fallback).toHaveBeenCalledWith("copy");
    expect(document.activeElement).toBe(pill.element());
    expect(document.querySelector("textarea")).toBeNull();
  });
});
