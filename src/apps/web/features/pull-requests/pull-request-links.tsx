import { IconLink } from "@tabler/icons-react";
import { skipToken } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import {
  type BranchPullRequests,
  isSamePullRequestLink,
  type LinkPullRequest,
  type PullRequest,
  type PullRequestKind,
  PullRequestsApi,
  pullRequestNumber,
} from "#contracts/pull-requests/pull-requests.contract.ts";
import { Input } from "#web/components/ui/input.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  PullRequestStateIcon,
  pullRequestReference,
  pullRequestTerms,
} from "#web/features/pull-requests/pull-requests.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

export type SetPullRequestLinked = (
  branch: string,
  pullRequest: PullRequest,
  linked: boolean,
) => void;

export function usePullRequestLinking(): SetPullRequestLinked {
  const errorToast = useErrorToast();
  const changing = useRef(new Map<number, PullRequest>());
  const command = useCommand(PullRequestsApi.link, {
    answers: (_, input) => [
      answer(
        PullRequestsApi.list,
        { repositoryId: input.repositoryId },
        (current) =>
          current == null
            ? null
            : {
                ...current,
                branches: relinked(
                  current.branches,
                  input,
                  changing.current.get(input.number),
                ),
              },
      ),
    ],
  });
  return (branch, pullRequest, linked) => {
    changing.current.set(pullRequest.number, pullRequest);
    void command
      .run({ branch, number: pullRequest.number, linked })
      .then((result) => {
        changing.current.delete(pullRequest.number);
        errorToast.failure(
          linked ? "linkPullRequest" : "unlinkPullRequest",
          result,
        );
      });
  };
}

export function LinkPullRequestField({
  branch,
  kind,
  onLinked,
  setLinked,
}: {
  readonly branch: string;
  readonly kind: PullRequestKind;
  readonly onLinked: () => void;
  readonly setLinked: SetPullRequestLinked;
}) {
  const repositoryId = useRepositoryScope()?.repositoryId;
  const [reference, setReference] = useState("");
  const [unreadable, setUnreadable] = useState(false);
  const messageId = useId();
  const number = pullRequestNumber(reference);
  const { data, isError, isFetching } = useEnvironmentQuery(
    PullRequestsApi.find,
    repositoryId === undefined || number === undefined
      ? skipToken
      : { repositoryId, number },
    { changes: "none" },
  );
  const found =
    data?.pullRequest != null &&
    isSamePullRequestLink(data.pullRequest.url, reference)
      ? data.pullRequest
      : undefined;
  const problem =
    number === undefined
      ? unreadable
        ? "Enter a number or a link"
        : undefined
      : data?.pullRequest === null
        ? `No ${pullRequestTerms[data.kind].name} ${pullRequestTerms[data.kind].sigil}${number} in this repository`
        : data !== undefined && found === undefined
          ? "This link is for another repository"
          : isError
            ? "Couldn't look it up"
            : undefined;
  const message =
    problem ??
    (found === undefined && isFetching ? "Looking it up…" : undefined);
  const link = (pullRequest: PullRequest) => {
    setLinked(branch, pullRequest, true);
    onLinked();
  };
  return (
    <>
      <div className="flex items-center gap-2.5">
        <IconLink
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <Input
          aria-describedby={message === undefined ? undefined : messageId}
          aria-invalid={problem === undefined ? undefined : true}
          aria-label={`${pullRequestTerms[kind].title} number or link`}
          autoFocus
          className="h-7 sm:h-6.5"
          onChange={(event) => {
            setReference(event.target.value);
            setUnreadable(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (found !== undefined) link(found);
            else setUnreadable(reference.trim() !== "");
          }}
          placeholder="Number or link"
          value={reference}
        />
      </div>
      {found === undefined ? null : (
        <button
          className="mt-1.5 flex h-6 w-full min-w-0 items-center gap-2.5 rounded-control pl-6 text-left text-body outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30"
          onClick={() => link(found)}
          type="button"
        >
          <PullRequestStateIcon pullRequest={found} />
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {pullRequestReference(found)}
          </span>
          <span className="min-w-0 flex-1 truncate text-foreground/85">
            {found.title}
          </span>
          <kbd className="shrink-0 font-sans text-badge text-muted-foreground">
            Enter
          </kbd>
        </button>
      )}
      {message === undefined ? null : (
        <p
          className={`mt-1.5 pl-6 text-body ${problem === undefined ? "text-muted-foreground" : "text-destructive"}`}
          id={messageId}
          role="status"
        >
          {message}
        </p>
      )}
    </>
  );
}

function relinked(
  list: readonly BranchPullRequests[],
  { branch, linked, number }: LinkPullRequest,
  pullRequest: PullRequest | undefined,
): readonly BranchPullRequests[] {
  const kept = (
    list.find((entry) => entry.branch === branch)?.pullRequests ?? []
  ).filter((candidate) => candidate.number !== number);
  const pullRequests =
    linked && pullRequest !== undefined ? [pullRequest, ...kept] : kept;
  const others = list.filter((entry) => entry.branch !== branch);
  return pullRequests.length === 0
    ? others
    : [...others, { branch, pullRequests }];
}
