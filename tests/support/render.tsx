import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  cleanup,
  type RenderOptions,
  render as renderComponent,
} from "vitest-browser-react";
import type { EnvironmentAuthorizationFailure } from "#contracts/environment-authorization/environment-authorization.contract.ts";
import {
  fakeRequests,
  idleOperation,
  noSubscriptions,
} from "#tests-support/fake-requests.ts";
import type {
  LocalEnvironmentSession,
  LocalEnvironmentSessionState,
} from "#web/app/environment/local-environment-session.ts";
import { NotificationsProvider } from "#web/features/notifications/notifications.tsx";
import {
  type Environment,
  EnvironmentProvider,
} from "#web/platform/query/environment-context.tsx";
import { createEnvironmentInvalidation } from "#web/platform/query/environment-invalidation.ts";
import { createEnvironmentQueryClient } from "#web/platform/query/environment-query.ts";

const queryClients = new Set<QueryClient>();
const invalidations = new Set<
  ReturnType<typeof createEnvironmentInvalidation>
>();

export async function cleanUpRendered() {
  await cleanup();
  for (const invalidation of invalidations) invalidation.close();
  invalidations.clear();
  for (const queryClient of queryClients) queryClient.clear();
  queryClients.clear();
}

export async function render(
  children: ReactNode,
  {
    environment = {},
    queryClient = createEnvironmentQueryClient(),
    notifications = {},
    ...options
  }: RenderOptions & {
    environment?: Partial<Environment>;
    queryClient?: QueryClient;
    notifications?: Partial<
      Omit<ComponentProps<typeof NotificationsProvider>, "children">
    >;
  } = {},
) {
  const value = testEnvironment(environment);
  queryClients.add(queryClient);
  const Wrapper = options.wrapper;
  const view = await flushSync(() =>
    renderComponent(children, {
      ...options,
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          <EnvironmentProvider environment={value}>
            <NotificationsProvider
              currentRepositoryId={notifications.currentRepositoryId}
              currentWorktreePath={notifications.currentWorktreePath}
              openRepository={notifications.openRepository ?? (() => {})}
              openGitSettings={notifications.openGitSettings ?? (() => {})}
              repositories={notifications.repositories ?? []}
            >
              {Wrapper === undefined ? children : <Wrapper>{children}</Wrapper>}
            </NotificationsProvider>
          </EnvironmentProvider>
        </QueryClientProvider>
      ),
    }),
  );
  return {
    ...view,
    rerender: (next: ReactNode) => flushSync(() => view.rerender(next)),
  };
}

export function testEnvironment(
  environment: Partial<Environment> = {},
): Environment {
  return {
    environmentId: crypto.randomUUID(),
    requests: fakeRequests(idleOperation),
    subscribe: noSubscriptions,
    connected: true,
    readable: true,
    writable: true,
    status: {
      availability: "available",
      connectionState: "Connected",
      status: "Available",
    },
    ...environment,
  };
}

export const reconnecting = {
  connected: false,
  status: {
    availability: "connecting",
    connectionState: "Reconnecting",
    status: "Reconnecting",
  },
} satisfies Partial<Environment>;

export function pairingSession(
  failure?: EnvironmentAuthorizationFailure["_tag"],
): LocalEnvironmentSession {
  const state: LocalEnvironmentSessionState =
    failure === undefined
      ? { _tag: "PairingRequired" }
      : {
          _tag: "AuthorizationFailed",
          failure: {
            _tag: "EnvironmentAccessDenied",
            failure: { _tag: failure },
          },
        };
  const unsubscribe = () => undefined;
  return {
    getSnapshot: () => state,
    start: () => undefined,
    stop: () => undefined,
    subscribe: () => unsubscribe,
  };
}

export function testChanges(queryClient = createEnvironmentQueryClient()) {
  const invalidation = createEnvironmentInvalidation(queryClient);
  invalidations.add(invalidation);
  return { queryClient, publish: invalidation.changed };
}
