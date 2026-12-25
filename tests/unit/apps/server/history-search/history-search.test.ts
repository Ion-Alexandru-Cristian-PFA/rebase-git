import { expect, it } from "vite-plus/test";
import type {
  SearchMatch,
  SearchUpdate,
} from "#contracts/history-search/history-search.contract.ts";
import type { GitCommandRunner } from "#server/adapters/local-git/git-commands.ts";
import { historySearchFeature } from "#server/features/history-search/history-search.ts";
import type { RepositoryAccess } from "#server/repository/repository-access.ts";

const oids = ["a", "b", "c"].map((character) => character.repeat(40));
const output = oids
  .map((oid) => `commit ${oid}\n\x1e${oid}\0needle in ${oid[0]}\n`)
  .join("");

it("finds every match wherever Git's output is split", async () => {
  for (let split = 1; split < output.length; split++) {
    const matches = await search([output.slice(0, split), output.slice(split)]);
    expect(
      matches.map(({ oid }) => oid),
      `split at ${split}`,
    ).toEqual(oids);
  }
});

async function search(chunks: readonly string[]) {
  const git: Partial<GitCommandRunner> = {
    stream: async function* () {
      yield* chunks;
    },
  };
  const access: Partial<RepositoryAccess> = {
    requireWorktree: async () => undefined as never,
  };
  const [route] = historySearchFeature({
    access: access as RepositoryAccess,
    git: git as GitCommandRunner,
  }).routes;
  const updates = route?.handle(
    {
      repositoryId: "repository",
      worktreePath: "/repo",
      within: "Messages",
      text: "needle",
      roots: oids,
    } as never,
    { signal: new AbortController().signal } as never,
  ) as AsyncIterable<SearchUpdate>;
  const matches: SearchMatch[] = [];
  for await (const update of updates)
    if (update._tag === "SearchMatches") matches.push(...update.matches);
  return matches;
}
