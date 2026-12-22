import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Query } from "@tanstack/react-query";
import {
  experimental_createQueryPersister,
  type PersistedClient,
  type PersistedQuery,
  type Persister,
  type PersistQueryClientOptions,
} from "@tanstack/react-query-persist-client";
import { createStore, del, entries, get, set } from "idb-keyval";
import { environmentProtocol } from "#contracts/environment-connection/environment-rpc.contract.ts";

type EnvironmentQueryPersistence = Omit<
  PersistQueryClientOptions,
  "queryClient"
>;

const buster = `protocol-${environmentProtocol}`;

const storedQueries = experimental_createQueryPersister({
  storage: indexedStorage<PersistedQuery>(
    "rebase-environment-query",
    "queries",
  ),
  serialize: (query) => query,
  deserialize: (query) => query,
  buster,
  maxAge: 7 * 86_400_000,
});

export const queryPersister: typeof storedQueries.persisterFn = (
  queryFn,
  { signal, ...context },
  query,
) => storedQueries.persisterFn(queryFn, { ...context, signal }, query);

export const removeExpiredQueries = storedQueries.persisterGc;

export function createEnvironmentQueryPersistence(): EnvironmentQueryPersistence {
  const storage = indexedStorage<string>(
    "rebase-environment-queries",
    "clients",
  );
  return {
    persister: persistOnlyChanges(
      createAsyncStoragePersister({
        key: "environment-queries",
        storage,
        deserialize: (value) => unconfirmedClient(JSON.parse(value)),
      }),
    ),
    buster,
    maxAge: Number.POSITIVE_INFINITY,
    dehydrateOptions: { shouldDehydrateQuery: persistedQuery },
    hydrateOptions: {
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    },
  };
}

function indexedStorage<Value>(database: string, table: string) {
  const store = createStore(database, table);
  return {
    getItem: (key: string) => quietly(() => get<Value>(key, store)),
    setItem: (key: string, value: Value) =>
      quietly(() => set(key, value, store)),
    removeItem: (key: string) => quietly(() => del(key, store)),
    entries: async () =>
      (await quietly(() => entries<string, Value>(store))) ?? [],
  };
}

async function quietly<Value>(run: () => Promise<Value>) {
  try {
    return await run();
  } catch {
    return undefined;
  }
}

function persistedQuery(query: Query) {
  return query.meta?.persist === "snapshot" && query.state.data !== undefined;
}

function unconfirmedClient(client: PersistedClient): PersistedClient {
  return {
    ...client,
    clientState: {
      ...client.clientState,
      queries: client.clientState.queries.map((query) => ({
        ...query,
        state: {
          ...query.state,
          status: "success",
          dataUpdatedAt: 0,
          error: null,
          fetchFailureCount: 0,
          fetchFailureReason: null,
          dataUpdateCount: 0,
          errorUpdateCount: 0,
          isInvalidated: true,
        },
      })),
    },
  };
}

export function persistOnlyChanges(persister: Persister): Persister {
  let saved: string | undefined;
  return {
    persistClient: (client) => {
      const version = persistedVersion(client);
      if (version === saved) return;
      saved = version;
      return persister.persistClient(client);
    },
    restoreClient: persister.restoreClient,
    removeClient: () => {
      saved = undefined;
      return persister.removeClient();
    },
  };
}

const dataVersions = new WeakMap<object, number>();
let lastDataVersion = 0;

function persistedVersion(client: PersistedClient) {
  return client.clientState.queries
    .map(({ queryHash, state }) => `${queryHash}@${dataVersion(state.data)}`)
    .join("\n");
}

function dataVersion(data: unknown) {
  if (typeof data !== "object" || data === null) return JSON.stringify(data);
  const known = dataVersions.get(data);
  if (known !== undefined) return known;
  lastDataVersion += 1;
  dataVersions.set(data, lastDataVersion);
  return lastDataVersion;
}
