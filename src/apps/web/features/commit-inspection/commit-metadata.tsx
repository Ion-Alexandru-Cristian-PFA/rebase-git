import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { Fragment, useContext, useId, useState } from "react";
import type { CommitInspection } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { isAnyPullRequestLink } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { SignatureCheck } from "#contracts/signature-verification/signature-verification.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { SignatureStatus } from "#web/features/signature-verification/signature-status.tsx";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const fence = /^\s*```/;
const ownLine = /^\s*(\||#+\s|```)/;
const blockStart = /^(\s{4}|\t|\s*([-*+>]\s|\d+[.)]\s)|[A-Za-z][\w-]*: )/;
const reference = /(https?:\/\/[^\s<>"`]+|\b[0-9a-f]{7,64}\b)/;
const linkClass =
  "rounded-control underline decoration-muted-foreground/60 underline-offset-2 outline-none hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring/30";

export function CommitMetadata({
  details,
  signature,
  onOpenCommit,
}: {
  readonly details: CommitInspection;
  readonly signature: SignatureCheck | undefined;
  readonly onOpenCommit: (oid: string) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [subject = "", ...message] = details.message.trimEnd().split("\n");
  const body = reflowMessage(message.join("\n"));
  const lede = body.split(/\n\s*\n/, 1)[0] ?? "";
  const { author, committer, parents } = details;
  const recommitted =
    committer.name !== author.name ||
    committer.email !== author.email ||
    committer.date !== author.date;
  const [base, ...merged] = parents;
  const commit = (oid: string) => (
    <CommitLink
      key={oid}
      label={oid.slice(0, 8)}
      onOpen={() => onOpenCommit(oid)}
    />
  );
  const linked = (text: string) => (
    <LinkedText text={text} details={details} onOpenCommit={onOpenCommit} />
  );

  return (
    <header
      id={id}
      className="max-h-[50%] shrink-0 overflow-auto border-border border-b px-4 py-3 text-meta"
    >
      <h2
        className={`break-words text-control font-semibold ${expanded ? "" : "line-clamp-2"}`}
      >
        {linked(subject)}
      </h2>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground">
        <span className="min-w-0 break-words">
          {author.name}
          {expanded ? ` <${author.email}>` : ""}
        </span>
        <time className="tabular-nums" dateTime={author.date}>
          {formatDate(author.date)}
        </time>
        {recommitted && (expanded || !sameDay(author.date, committer.date)) ? (
          <span className="min-w-0 break-words">
            Committed{" "}
            <time className="tabular-nums" dateTime={committer.date}>
              {formatDate(committer.date)}
            </time>
            {committer.name === author.name && committer.email === author.email
              ? ""
              : ` by ${committer.name}${expanded ? ` <${committer.email}>` : ""}`}
          </span>
        ) : null}
        <CopyPill
          value={details.oid}
          className="rounded-control font-mono hover:text-foreground focus-visible:outline-1 focus-visible:outline-primary"
        >
          {details.oid.slice(0, 8)}
        </CopyPill>
        {base === undefined ? null : (
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            {merged.length === 0 ? (
              <>Parent {commit(base)}</>
            ) : (
              <>
                Merged {merged.map(commit)} into {commit(base)}
              </>
            )}
          </span>
        )}
        <SignatureStatus result={signature} />
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto h-auto gap-0.5 px-0 py-0 text-muted-foreground aria-expanded:bg-transparent sm:h-auto"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Less" : "More"}
          {expanded ? (
            <IconChevronUp className="size-3.5" aria-hidden="true" />
          ) : (
            <IconChevronDown className="size-3.5" aria-hidden="true" />
          )}
        </Button>
      </div>
      {body ? (
        <p
          className={`mt-2 whitespace-pre-wrap break-words text-body text-muted-foreground ${expanded ? "" : "line-clamp-2"}`}
        >
          {linked(expanded ? body : lede)}
        </p>
      ) : null}
    </header>
  );
}

function CommitLink({
  label,
  onOpen,
}: {
  readonly label: string;
  readonly onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Open commit ${label}`}
      className={`inline font-mono ${linkClass}`}
      onClick={onOpen}
    >
      {label}
    </button>
  );
}

function LinkedText({
  text,
  details,
  onOpenCommit,
}: {
  readonly text: string;
  readonly details: Pick<CommitInspection, "oid" | "mentions">;
  readonly onOpenCommit: (oid: string) => void;
}) {
  const inDesktopApp = useContext(RepositoryFilesystem) !== undefined;
  return text.split(reference).map((part, index) => {
    if (index % 2 === 0) return part;
    const key = `${index}:${part}`;
    if (part.startsWith("http")) {
      const url = withoutTrailingPunctuation(part);
      return (
        <Fragment key={key}>
          {(inDesktopApp ? isAnyPullRequestLink(url) : URL.canParse(url)) ? (
            <a
              className={`break-all ${linkClass}`}
              href={url}
              rel="noreferrer noopener"
              target="_blank"
            >
              {url}
            </a>
          ) : (
            url
          )}
          {part.slice(url.length)}
        </Fragment>
      );
    }
    const mention = details.mentions.find((mention) => mention.text === part);
    return mention === undefined || mention.oid === details.oid ? (
      part
    ) : (
      <CommitLink
        key={key}
        label={part}
        onOpen={() => onOpenCommit(mention.oid)}
      />
    );
  });
}

function withoutTrailingPunctuation(url: string): string {
  const trimmed = url.replace(/[.,;:!?'*\]}]+$/, "");
  return trimmed.endsWith(")") && !trimmed.includes("(")
    ? withoutTrailingPunctuation(trimmed.slice(0, -1))
    : trimmed;
}

function sameDay(one: string, other: string) {
  return new Date(one).toDateString() === new Date(other).toDateString();
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

function reflowMessage(message: string) {
  const lines = message.trim().split("\n");
  let text = "";
  let fenced = false;
  for (const [index, line] of lines.entries()) {
    const previous = lines[index - 1];
    if (previous === undefined) text = line;
    else if (
      fenced ||
      line.trim() === "" ||
      previous.trim() === "" ||
      ownLine.test(line) ||
      ownLine.test(previous) ||
      blockStart.test(line)
    )
      text += `\n${line}`;
    else text += ` ${line.trim()}`;
    if (fence.test(line)) fenced = !fenced;
  }
  return text;
}
