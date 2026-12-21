import {
  focusManager,
  hashKey,
  keepPreviousData,
  type Query,
  QueryClient,
  type SkipToken,
  skipToken,
  type UseQueryOptions,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import type {
  EnvironmentRoute,
  RouteFailure,
  RouteInput,
  RouteSuccess,
} from "#contracts/environment-connection/environment-route.contract.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import type {
  EnvironmentChangeScope,
  EnvironmentQueryPersistence,
} from "#web/platform/query/environment-query-meta.ts";
import { queryPersister } from "#web/platform/query/environment-query-persistence.ts";
import {
  type RequestFailure,
  requestFailure,
} from "#web/platform/query/request-failure.ts";

export type QueryFailure<Route extends EnvironmentRoute> = RequestFailure<
  RouteFailure<Route>
>;

export interface EnvironmentQueryOptions<Data> {
  readonly enabled?: boolean;
  readonly cancelWhenDisabled?: boolean;
  readonly changes: EnvironmentChangeScope;
  readonly persist?: EnvironmentQueryPersistence;
  readonly version?: string;
  readonly staleTime?: number | ((data: Data | undefined) => number);
  readonly gcTime?: number;
  readonly select?: (data: Data) => Data;
  readonly refetchInterval?:
    | number
    | ((data: Data | undefined) => number | false);
  readonly refetchOnWindowFocus?: boolean | "always";
  readonly refetchOnMount?: boolean;
  readonly keepPrevious?: boolean | "version";
}

export function environmentQueryKey<Route extends EnvironmentRoute>(
  environmentId: string | undefined,
  repositoryId: string | null,
  route: Route,
  input: RouteInput<Route> | null,
  version?: string,
) {
  return [
    "environment",
    environmentId ?? null,
    repositoryId,
    route._tag,
    input,
    ...(version === undefined ? [] : [version]),
  ] as const;
}

export function isRouteQuery(
  query: Query,
  route: EnvironmentRoute,
  environmentId?: string,
) {
  const [, queryEnvironmentId, , tag] = query.queryKey;
  return (
    tag === route._tag &&
    (environmentId === undefined || queryEnvironmentId === environmentId)
  );
}

export function useEnvironmentQuery<Route extends EnvironmentRoute>(
  route: Route,
  input: RouteInput<Route> | SkipToken,
  {
    enabled = true,
    cancelWhenDisabled = true,
    changes,
    persist,
    version,
    keepPrevious = false,
    refetchInterval,
    staleTime,
    ...queryOptions
  }: EnvironmentQueryOptions<RouteSuccess<Route>>,
) {
  const { environmentId, requests, connected } = useEnvironment();
  const repositoryId = input === skipToken ? null : inputRepositoryId(input);
  const queryKey = environmentQueryKey(
    environmentId,
    repositoryId,
    route,
    input === skipToken ? null : input,
    version,
  );
  const active = connected && environmentId !== undefined && enabled;
  const query = useQuery<RouteSuccess<Route>, QueryFailure<Route>>({
    ...queryOptions,
    queryKey,
    queryFn:
      input === skipToken ? skipToken : routeRequest(requests, route, input),
    enabled: active,
    meta: { changes, repositoryId, persist },
    ...(persist === "query" ? { persister: queryPersister } : {}),
    ...(keepPrevious
      ? {
          placeholderData:
            keepPrevious === "version"
              ? previousVersion(
                  environmentQueryKey(
                    environmentId,
                    repositoryId,
                    route,
                    input === skipToken ? null : input,
                  ),
                )
              : keepPreviousData,
        }
      : {}),
    ...(staleTime === undefined
      ? {}
      : {
          staleTime:
            typeof staleTime === "number"
              ? staleTime
              : ({ state }) => staleTime(state.data),
        }),
    ...(refetchInterval === undefined
      ? {}
      : {
          refetchInterval:
            typeof refetchInterval === "number"
              ? refetchInterval
              : ({ state }) => refetchInterval(state.data),
        }),
  });
  useCancelWhileInactive(
    useQueryClient(),
    hashKey(queryKey),
    active || !cancelWhenDisabled,
  );
  return query;
}

function previousVersion(inputKey: readonly unknown[]) {
  return <Data>(
    previous: Data | undefined,
    query: { readonly queryKey: readonly unknown[] } | undefined,
  ) =>
    query !== undefined &&
    hashKey(query.queryKey.slice(0, inputKey.length)) === hashKey(inputKey)
      ? previous
      : undefined;
}

export function useEnvironmentQueries<Route extends EnvironmentRoute>(
  route: Route,
  inputs: readonly RouteInput<Route>[],
  {
    enabled = true,
    changes,
    staleTime,
    refetchOnWindowFocus,
  }: Pick<
    EnvironmentQueryOptions<RouteSuccess<Route>>,
    "changes" | "refetchOnWindowFocus"
  > & {
    readonly enabled?: boolean | ((input: RouteInput<Route>) => boolean);
    readonly staleTime?: number;
  },
) {
  const { environmentId, requests, connected } = useEnvironment();
  return useQueries({
    queries: inputs.map(
      (input): UseQueryOptions<RouteSuccess<Route>, QueryFailure<Route>> => {
        const repositoryId = inputRepositoryId(input);
        return {
          ...(staleTime === undefined ? {} : { staleTime }),
          ...(refetchOnWindowFocus === undefined
            ? {}
            : { refetchOnWindowFocus }),
          queryKey: environmentQueryKey(
            environmentId,
            repositoryId,
            route,
            input,
          ),
          queryFn: routeRequest(requests, route, input),
          enabled:
            connected &&
            environmentId !== undefined &&
            (typeof enabled === "boolean" ? enabled : enabled(input)),
          meta: { changes, repositoryId },
        };
      },
    ),
  });
}

export function useEnvironmentFetch<Route extends EnvironmentRoute>(
  route: Route,
  {
    changes,
    version,
    gcTime,
  }: Pick<
    EnvironmentQueryOptions<RouteSuccess<Route>>,
    "changes" | "version" | "gcTime"
  >,
) {
  const { environmentId, requests } = useEnvironment();
  const queryClient = useQueryClient();
  return (input: RouteInput<Route>) => {
    const repositoryId = inputRepositoryId(input);
    return queryClient.fetchQuery<RouteSuccess<Route>, QueryFailure<Route>>({
      queryKey: environmentQueryKey(
        environmentId,
        repositoryId,
        route,
        input,
        version,
      ),
      queryFn: routeRequest(requests, route, input),
      meta: { changes, repositoryId },
      ...(gcTime === undefined ? {} : { gcTime }),
    });
  };
}

function routeRequest<Route extends EnvironmentRoute>(
  requests: ReturnType<typeof useEnvironment>["requests"],
  route: Route,
  input: RouteInput<Route>,
) {
  return async ({ signal }: { readonly signal: AbortSignal }) => {
    try {
      return (await requests(route, input, { signal })) as RouteSuccess<Route>;
    } catch (error) {
      throw requestFailure(error);
    }
  };
}

function useCancelWhileInactive(
  queryClient: QueryClient,
  queryHash: string,
  active: boolean,
) {
  useEffect(() => {
    if (active) return;
    const query = queryClient.getQueryCache().get(queryHash);
    if (query !== undefined && !query.isActive())
      void query.cancel({ revert: true });
  }, [active, queryClient, queryHash]);
}

export function inputRepositoryId(input: unknown) {
  return typeof input === "object" &&
    input !== null &&
    "repositoryId" in input &&
    typeof input.repositoryId === "string"
    ? input.repositoryId
    : null;
}

export function createEnvironmentQueryClient() {
  focusManager.setEventListener(listenForWindowFocus);
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnReconnect: false,
      },
      mutations: {
        networkMode: "always",
      },
    },
  });
}

function listenForWindowFocus(onFocus: () => void) {
  if (typeof window === "undefined") return undefined;
  let away = false;
  const leave = () => {
    away = true;
  };
  const back = () => {
    if (document.visibilityState === "hidden") away = true;
    else if (away) {
      away = false;
      onFocus();
    }
  };
  window.addEventListener("blur", leave);
  window.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  return () => {
    window.removeEventListener("blur", leave);
    window.removeEventListener("visibilitychange", back);
    window.removeEventListener("focus", back);
  };
}
