import { IconDatabase, IconTrash } from "@tabler/icons-react";
import type { ReactNode } from "react";
import type { RepositoryCatalogEntry } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  SettingsRow,
  SettingsSection,
} from "#web/components/ui/settings-layout.tsx";
import {
  formatCacheSize,
  formatCommitCount,
} from "#web/features/history-storage/format-cache-size.ts";
import { RepositoryBadge } from "#web/features/repository-catalog/repository-badge.tsx";
import { useRepositoryCatalog } from "#web/features/repository-catalog/use-repository-catalog.ts";
import type {
  HistoryCache,
  HistoryStorage,
} from "#web/features/repository-history/history-worker-protocol.ts";
import { ageLabel, useNow } from "#web/lib/age-label.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

interface StoredHistory {
  readonly cache: HistoryCache;
  readonly repository: RepositoryCatalogEntry | undefined;
  readonly name: string;
  readonly detail: string;
  readonly label: string;
}

interface Catalog {
  readonly repositories: readonly RepositoryCatalogEntry[];
  readonly loaded: boolean;
}

export function HistoryStorageBreakdown({
  storage,
  pending,
  onClear,
  clearAll,
}: {
  readonly storage: HistoryStorage;
  readonly pending: boolean;
  readonly onClear: (cache: HistoryCache) => void;
  readonly clearAll?: ReactNode;
}) {
  const now = useNow();
  const { environmentId } = useEnvironment();
  const catalog = useRepositoryCatalog();
  const histories = storedHistories(storage.caches, catalog, environmentId);
  return (
    <>
      {storage.usageBytes === undefined ? null : (
        <SettingsSection title="This browser">
          <div className="flex items-baseline justify-between gap-3 px-3 py-3 text-meta text-muted-foreground/80 sm:px-4">
            <span>
              <span className="text-control font-medium text-foreground tabular-nums">
                {formatCacheSize(storage.usageBytes)}
              </span>{" "}
              used
            </span>
            {storage.quotaBytes === undefined ? null : (
              <span>
                {formatCacheSize(
                  Math.max(0, storage.quotaBytes - storage.usageBytes),
                )}{" "}
                available
              </span>
            )}
          </div>
        </SettingsSection>
      )}
      <SettingsSection action={clearAll} title="Projects">
        {histories.map(({ cache, repository, name, detail, label }) => (
          <SettingsRow
            description={`${detail} · ${formatCommitCount(cache.commitCount)} · ${
              cache.open
                ? "Open now"
                : `Last opened ${ageLabel(cache.lastOpenedAt / 1_000, now).replace("now", "just now")}`
            }`}
            icon={
              repository === undefined ? (
                <IconDatabase
                  aria-hidden="true"
                  className="size-4.5 text-muted-foreground"
                />
              ) : (
                <RepositoryBadge
                  className="size-6 rounded-control text-badge"
                  color={repository.color}
                  name={repository.name}
                />
              )
            }
            key={cacheKey(cache)}
            title={name}
            value={formatCacheSize(cache.estimatedBytes)}
          >
            <Button
              aria-label={label}
              disabled={pending}
              onClick={() => onClear(cache)}
              size="icon-xs"
              variant="ghost"
            >
              <IconTrash aria-hidden="true" className="size-4" />
            </Button>
          </SettingsRow>
        ))}
        {histories.length === 0 && (
          <p className="px-3 py-3 text-meta text-muted-foreground sm:px-4">
            No downloaded history
          </p>
        )}
      </SettingsSection>
    </>
  );
}

function storedHistories(
  caches: readonly HistoryCache[],
  catalog: Catalog,
  environmentId: string | undefined,
): readonly StoredHistory[] {
  return caches
    .filter((cache) => cache.open || cache.commitCount > 0)
    .toSorted((left, right) => right.commitCount - left.commitCount)
    .map((cache) => {
      const repository =
        cache.environmentId === environmentId
          ? catalog.repositories.find(
              ({ id, logicalRepositoryId }) =>
                (logicalRepositoryId ?? id) === cache.repositoryId,
            )
          : undefined;
      if (repository === undefined) {
        const unnamed = unnamedHistory(cache, catalog, environmentId);
        return {
          cache,
          repository,
          ...unnamed,
          label: `Clear downloaded history for ${unnamed.name.toLowerCase()} with ${formatCommitCount(cache.commitCount)}`,
        };
      }
      return {
        cache,
        repository,
        name: repository.name,
        detail: repository.path,
        label: `Clear downloaded history for ${repository.name}`,
      };
    });
}

function unnamedHistory(
  cache: HistoryCache,
  catalog: Catalog,
  environmentId: string | undefined,
) {
  if (cache.environmentId !== environmentId)
    return {
      name: "Unknown project",
      detail: "From another Rebase",
    };
  if (!catalog.loaded)
    return {
      name: "Unknown project",
      detail: "Your project list is unavailable",
    };
  return { name: "Removed project", detail: "No longer in your projects" };
}

function cacheKey(cache: HistoryCache) {
  return `${cache.environmentId}/${cache.repositoryId}`;
}
