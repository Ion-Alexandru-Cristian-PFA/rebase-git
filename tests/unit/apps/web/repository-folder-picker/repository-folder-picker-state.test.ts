import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentDirectoryEntry } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import {
  filterDirectoryEntries,
  folderName,
  modifiedDateLabel,
  pathFromHome,
  repositorySelectionError,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";

const entries = [
  {
    kind: "Folder",
    name: "rebase-git",
    path: "/rebase-git",
    type: "directory",
  },
  { kind: "Markdown", name: "notes.md", path: "/notes.md", type: "file" },
] satisfies readonly EnvironmentDirectoryEntry[];

describe("repository folder picker state", () => {
  it("shortens only paths inside the home folder", () => {
    expect(pathFromHome("/home/alex/code/shop", "/home/alex")).toBe(
      "~/code/shop",
    );
    expect(pathFromHome("C:\\Users\\Alex\\shop", "C:\\Users\\Alex")).toBe(
      "~\\shop",
    );
    expect(pathFromHome("/home/alexandra/shop", "/home/alex")).toBe(
      "/home/alexandra/shop",
    );
    expect(pathFromHome("/root/shop", "/")).toBe("/root/shop");
    expect(pathFromHome("/srv/shop", undefined)).toBe("/srv/shop");
  });

  it("filters the current directory without changing its ordering", () => {
    expect(filterDirectoryEntries(entries, "BASE")).toEqual([entries[0]]);
    expect(filterDirectoryEntries(entries, " ")).toBe(entries);
  });

  it("lists a hidden folder only for a filter that starts with a dot", () => {
    const hidden = {
      kind: "Repository",
      name: ".dotfiles",
      path: "/.dotfiles",
      type: "directory",
    } satisfies EnvironmentDirectoryEntry;

    expect(filterDirectoryEntries([hidden, ...entries], "")).toEqual(entries);
    expect(filterDirectoryEntries([hidden, ...entries], "files")).toEqual([]);
    expect(filterDirectoryEntries([hidden, ...entries], ".dot")).toEqual([
      hidden,
    ]);
  });

  it("names a folder by its last path segment on any platform", () => {
    expect(folderName("/home/alex/code/rebase-git/")).toBe("rebase-git");
    expect(folderName("C:\\Users\\alex\\notes")).toBe("notes");
    expect(folderName("/")).toBe("/");
  });

  it("uses compact modified-date labels", () => {
    const now = new Date(2026, 7, 25, 12).getTime();
    const today = new Date(2026, 7, 25, 8).toISOString();
    const yesterday = new Date(2026, 7, 24, 8).toISOString();
    expect(modifiedDateLabel(today, now)).toBe("Today");
    expect(modifiedDateLabel(yesterday, now)).toBe("Yesterday");
  });

  it("explains Git validation only after selection", () => {
    expect(
      repositorySelectionError({
        _tag: "Rejected",
        failure: { _tag: "RepositoryPathRejected", reason: "NotRepository" },
      }),
    ).toBe("This folder is not a Git repository.");
  });
});
