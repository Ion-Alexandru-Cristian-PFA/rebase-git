import { skipToken } from "@tanstack/react-query";
import { RepositoryPushApi } from "#contracts/repository-push/repository-push.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import type { Push } from "#web/features/remote-sync/push.tsx";
import {
  destinationName,
  type ForcePushReview,
} from "#web/features/remote-sync/push-target.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function ForcePushQuestion({ push }: { readonly push: Push }) {
  if (push.review === null) return null;
  return <ForcePushConfirmation push={push} review={push.review} />;
}

function ForcePushConfirmation({
  push,
  review,
}: {
  readonly push: Push;
  readonly review: ForcePushReview;
}) {
  const { data, isError, refetch } = useRemoteOnlyCommits({
    branch: review.branch,
    tip: review.sourceOid,
    remoteOid: review.expectedOid,
  });
  const commits = data?.commits ?? [];
  const { removed } = review;
  return (
    <ConfirmNotice
      action="Force push"
      busy={push.running ? "Force pushing" : undefined}
      disabled={!push.canRun || data === undefined}
      onCancel={push.cancel}
      onConfirm={push.confirm}
      onStop={push.stop}
      title={`Force push ${review.branch} to ${destinationName(review.destination)}?`}
    >
      <p>
        {removed === 1
          ? "1 commit will be removed from the remote branch:"
          : `${removed.toLocaleString()} commits will be removed from the remote branch:`}
      </p>
      {data !== undefined ? null : isError ? (
        <div role="alert" className="mt-1 flex items-center gap-2">
          Couldn't list them.
          <Button onClick={() => void refetch()} size="xs" variant="outline">
            Retry
          </Button>
        </div>
      ) : (
        <p role="status" className="mt-1">
          Loading…
        </p>
      )}
      <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
        {commits.map(({ oid, subject, author }) => (
          <li key={oid} className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-foreground">
              {subject}
            </span>
            <span className="max-w-2/5 shrink-0 truncate text-meta">
              {author}
            </span>
          </li>
        ))}
        {commits.length > 0 && removed > commits.length ? (
          <li>and {(removed - commits.length).toLocaleString()} more</li>
        ) : null}
      </ul>
    </ConfirmNotice>
  );
}

export function useRemoteOnlyCommits(
  compared:
    | {
        readonly branch: string;
        readonly tip: string;
        readonly remoteOid: string;
      }
    | undefined,
) {
  const scope = useRepositoryScope();
  return useEnvironmentQuery(
    RepositoryPushApi.remoteOnly,
    scope === undefined || compared === undefined
      ? skipToken
      : {
          repositoryId: scope.repositoryId,
          worktreePath: scope.worktreePath,
          ...compared,
        },
    { changes: "refs" },
  );
}
