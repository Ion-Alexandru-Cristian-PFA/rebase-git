import { hashKey, type SkipToken, skipToken } from "@tanstack/react-query";
import { useState } from "react";
import type { z } from "zod";
import type {
  EnvironmentRoute,
  RouteInput,
} from "#contracts/environment-connection/environment-route.contract.ts";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import { useDiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import {
  type EnvironmentQueryOptions,
  useEnvironmentFetch,
  useEnvironmentQuery,
} from "#web/platform/query/environment-query.ts";
import {
  describeFailure,
  type TaggedFailure,
} from "#web/platform/query/request-failure.ts";

type DiffRoute = EnvironmentRoute<
  string,
  z.ZodType<{
    readonly whole?: boolean | undefined;
    readonly ignoreWhitespace?: boolean | undefined;
  }>,
  z.ZodType<ChangeDiff>,
  z.ZodType<TaggedFailure>
>;

export interface DiffRead {
  readonly value: ChangeDiff | undefined;
  readonly loading: boolean;
  readonly outdated: boolean;
  readonly error: string | null;
  readonly retry: () => void;
  readonly expanded: boolean;
  readonly expand: (expanded: boolean) => void;
  readonly loadWhole: (() => Promise<ChangeDiff>) | undefined;
  readonly showWhole: () => void;
}

export function useDiffRead<Route extends DiffRoute>(
  route: Route,
  requested: RouteInput<Route> | SkipToken,
  options: EnvironmentQueryOptions<ChangeDiff>,
): DiffRead {
  const [{ hideWhitespace }] = useDiffPreferences();
  const input: RouteInput<Route> | SkipToken =
    requested === skipToken || !hideWhitespace
      ? requested
      : { ...requested, ignoreWhitespace: true };
  const file = requested === skipToken ? null : hashKey([requested]);
  const [shownWhole, setShownWhole] = useState<string | null>(null);
  const [expandedRevision, setExpandedRevision] = useState<string | null>(null);
  const read = useEnvironmentQuery(route, input, options);
  const fetchDiff = useEnvironmentFetch(route, options);
  const revision = read.data?.revision ?? null;
  const expanded = revision !== null && revision === expandedRevision;
  const whole = useEnvironmentQuery(
    route,
    input !== skipToken &&
      ((file === shownWhole && read.data?.kind === "large") ||
        (expanded && !read.isPlaceholderData && read.data?.kind === "partial"))
      ? { ...input, whole: true }
      : skipToken,
    options,
  );
  const failed = whole.isError ? whole : read;
  return {
    value: whole.data ?? read.data,
    loading: read.isLoading || whole.isLoading,
    outdated: read.isPlaceholderData || whole.isPlaceholderData,
    error: failed.isError ? describeFailure(failed.error) : null,
    retry: () => void failed.refetch(),
    expanded,
    expand: (next) => setExpandedRevision(next ? revision : null),
    loadWhole:
      input === skipToken
        ? undefined
        : () => fetchDiff({ ...input, whole: true }),
    showWhole: () => setShownWhole(file),
  };
}
