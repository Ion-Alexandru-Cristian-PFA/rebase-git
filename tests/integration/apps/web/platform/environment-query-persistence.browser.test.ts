import type { PersistedQuery } from "@tanstack/react-query-persist-client";
import { createStore, keys, set } from "idb-keyval";
import { expect, it } from "vite-plus/test";
import { environmentProtocol } from "#contracts/environment-connection/environment-rpc.contract.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";
import { removeExpiredQueries } from "#web/platform/query/environment-query-persistence.ts";

it("removes stored queries that outlived their maximum age", async () => {
  const store = createStore("rebase-environment-query", "queries");
  const save = async (name: string, age: number) => {
    const queryClient = createEnvironmentQueryClient();
    queryClient.setQueryData([name], "image", { updatedAt: Date.now() - age });
    const query = queryClient.getQueryCache().find({ queryKey: [name] });
    if (query === undefined) throw new Error("Missing query");
    await set(
      `tanstack-query-${name}`,
      {
        buster: `protocol-${environmentProtocol}`,
        queryHash: query.queryHash,
        queryKey: query.queryKey,
        state: query.state,
      } satisfies PersistedQuery,
      store,
    );
  };
  await save("fresh", 0);
  await save("expired", 8 * 86_400_000);

  await removeExpiredQueries();

  expect(await keys(store)).toEqual(["tanstack-query-fresh"]);
});
