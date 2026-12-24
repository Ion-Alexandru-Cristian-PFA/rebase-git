import {
  type GitIdentity,
  GitIdentityApi,
} from "#contracts/git-identity/git-identity.contract.ts";
import type { EnvironmentEventPublisher } from "#server/adapters/environment-transport/environment-event-publisher.ts";
import type {
  EnvironmentFeature,
  RepositoryDependencies,
} from "#server/adapters/environment-transport/environment-routes.ts";
import {
  type ScopedConfig,
  scopedValue,
  writtenValue,
} from "#server/adapters/local-git/git-config-scopes.ts";
import { gitConfigSettingRoutes } from "#server/features/git-config-settings/git-config-setting.ts";

const keys = { name: "user.name", email: "user.email" } as const;

type IdentityKey = (typeof keys)[keyof typeof keys];

type IdentityConfig = ScopedConfig<IdentityKey>;

export function gitIdentityFeature(
  dependencies: RepositoryDependencies & {
    readonly events: EnvironmentEventPublisher;
  },
) {
  return {
    routes: gitConfigSettingRoutes(
      {
        api: GitIdentityApi,
        keys: [keys.name, keys.email],
        server: inherited,
        repository: (values) => ({
          local: pick((key) => writtenValue(values, "--local", key)),
          inherited: inherited(values),
        }),
        writes: (identity: GitIdentity | null) => ({
          [keys.name]: identity?.name ?? null,
          [keys.email]: identity?.email ?? null,
        }),
      },
      dependencies,
    ),
  } satisfies EnvironmentFeature;
}

function inherited(values: IdentityConfig) {
  return pick((key) => scopedValue(values, "--global", key));
}

function pick(value: (key: IdentityKey) => string | undefined): GitIdentity {
  const name = value(keys.name);
  const email = value(keys.email);
  return {
    ...(name === undefined ? {} : { name }),
    ...(email === undefined ? {} : { email }),
  };
}
