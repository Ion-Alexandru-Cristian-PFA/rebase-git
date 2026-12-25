import { describe, expect, it, onTestFinished } from "vite-plus/test";
import {
  HistorySearchApi,
  type SearchMatch,
  type SearchRequest,
} from "#contracts/history-search/history-search.contract.ts";
import { RepositoryCatalogApi } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { createCodeSearchRepository, git } from "#tests-support/git.ts";
import { openTestServer } from "#tests-support/server.ts";
import { removeTemporaryDirectory } from "#tests-support/temporary-directory.ts";

describe("code search", () => {
  it("finds commits whose changed lines contain the text, newest first, within a path", async () => {
    const { search, commits } = await codeSearch();

    const everywhere = await search({ text: "needle" });
    const plainText = await search({ text: "needle(" });
    const inSource = await search({ text: "needle", path: "src" });
    const inNamedFile = await search({ text: "const", path: "SEARCH.ts" });
    const capitals = await search({ text: "Needle" });

    expect(everywhere.matches).toEqual([
      { oid: commits[0], paths: ["docs/needle notes.md"] },
      { oid: commits[1], paths: ["src/search.ts"] },
      { oid: commits[3], paths: ["src/search.ts"] },
    ]);
    expect(everywhere.progress.at(-1)).toBe(100);
    expect(plainText.matches).toEqual([
      { oid: commits[0], paths: ["docs/needle notes.md"] },
    ]);
    expect(inSource.matches.map((match) => match.oid)).toEqual([
      commits[1],
      commits[3],
    ]);
    expect(inNamedFile.matches.map((match) => match.oid)).toEqual([
      commits[1],
      commits[2],
      commits[3],
    ]);
    expect(capitals.matches).toEqual([]);
  });

  it("finds commits by any line of their message and returns that line", async () => {
    const { search, commits, addCommit } = await codeSearch();
    const latest = await addCommit(
      "Tidy up\n\nThe first line.\nCloses the Needle report (again).",
    );
    const roots = [latest];

    const found = await search({ within: "Messages", text: "needle", roots });
    const plainText = await search({
      within: "Messages",
      text: "report (again)",
      roots,
    });
    const capitals = await search({
      within: "Messages",
      text: "Needle",
      roots,
    });

    const line = "…Closes the Needle report (again).";
    expect(found.matches).toEqual([
      { oid: latest, paths: [], line },
      { oid: commits[0], paths: [] },
      { oid: commits[1], paths: [] },
      { oid: commits[3], paths: [] },
    ]);
    expect(found.progress).toEqual([100]);
    expect(plainText.matches).toEqual([{ oid: latest, paths: [], line }]);
    expect(capitals.matches).toEqual([{ oid: latest, paths: [], line }]);
  });

  it("returns the words around a match deep in a long line", async () => {
    const { search, addCommit } = await codeSearch();
    const latest = await addCommit(
      `Squash\n\n${"filler ".repeat(300)}then it finds the thimble at last.`,
    );

    const found = await search({
      within: "Messages",
      text: "thimble",
      roots: [latest],
    });

    expect(found.matches[0]?.line).toMatch(
      /^…(filler ){1,5}then it finds the thimble at last\.$/,
    );
  });
});

async function codeSearch() {
  const directory = await createCodeSearchRepository();
  onTestFinished(() => removeTemporaryDirectory(directory));
  const server = await openTestServer();
  const requests = server.requests(server.owner);
  const { id: repositoryId } = await requests(RepositoryCatalogApi.remember, {
    path: directory,
  });
  const subscribe = (await server.connect(server.owner)).subscribe;
  const commits = (await git(directory, "rev-list", "main")).split("\n");
  return {
    commits,
    addCommit: async (message: string) => {
      await git(directory, "commit", "--allow-empty", "-m", message);
      return git(directory, "rev-parse", "HEAD");
    },
    search: async (
      input: Pick<SearchRequest, "text"> &
        Partial<Pick<SearchRequest, "path" | "roots" | "within">>,
    ) => {
      const matches: SearchMatch[] = [];
      const progress: number[] = [];
      await subscribe(
        HistorySearchApi.search,
        {
          repositoryId,
          worktreePath: directory,
          within: "Changes",
          roots: [commits[0] ?? ""],
          ...input,
        },
        (update) => {
          if (update._tag === "SearchMatches") matches.push(...update.matches);
          else progress.push(update.percent);
        },
        new AbortController().signal,
      );
      return { matches, progress };
    },
  };
}
