import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import {
  Fragment,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CommitInspection } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import { isAnyPullRequestLink } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { SignatureCheck } from "#contracts/signature-verification/signature-verification.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import type { CommitMatch } from "#web/features/commit-inspection/commit-input.ts";
import {
  columnsAsSearched,
  textRange,
} from "#web/features/file-diff/diff-find.tsx";
import { LineCounts } from "#web/features/file-diff/file-row-name.tsx";
import { RepositoryFilesystem } from "#web/features/file-paths/path-actions.ts";
import { usePullRequestLink } from "#web/features/pull-requests/pull-requests.tsx";
import { SignatureStatus } from "#web/features/signature-verification/signature-status.tsx";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const exactDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "long",
});

const webCommitterEmail = "noreply@github.com";

const fence = /^\s*```/;
const ownLine = /^\s*(\||#+\s|```)/;
const blockStart = /^(\s{4}|\t|\s*([-*+>]\s|\d+[.)]\s)|[A-Za-z][\w-]*: )/;
const reference = /(https?:\/\/[^\s<>"`]+|\b[0-9a-f]{7,64}\b|#\d{1,9}\b)/;
const linkClass =
  "rounded-control underline decoration-muted-foreground/85 underline-offset-2 outline-none hover:text-primary hover:decoration-current focus-visible:text-primary focus-ring";

export function CommitMetadata({
  details,
  match,
  signature,
  onOpenCommit,
}: {
  readonly match?: CommitMatch | undefined;
  readonly details: CommitInspection;
  readonly signature: SignatureCheck | undefined;
  readonly onOpenCommit: (oid: string) => void;
}) {
  const id = useId();
  const [choice, setChoice] = useState<{
    readonly match: CommitMatch | undefined;
    readonly expanded: boolean;
  }>();
  const expanded =
    choice !== undefined && choice.match === match
      ? choice.expanded
      : match !== undefined;
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const wanted = expanded ? match?.text : undefined;
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (wanted === undefined || body === null) return;
    return showInMessage(body, wanted);
  }, [wanted]);
  const [subject = "", ...message] = details.message.trimEnd().split("\n");
  const body = reflowMessage(message.join("\n"));
  const { author, committer, parents } = details;
  const byAnother =
    committer.name !== author.name || committer.email !== author.email;
  const recommitted = byAnother || committer.date !== author.date;
  const showsCommitDate = expanded || !sameDay(author.date, committer.date);
  const changed = details.files.reduce(
    (total, { lines }) => ({
      added: total.added + (lines?.added ?? 0),
      removed: total.removed + (lines?.removed ?? 0),
    }),
    { added: 0, removed: 0 },
  );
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
      className={`flex max-h-[50%] shrink-0 flex-col overflow-auto border-border border-b px-3 pt-2 text-meta in-data-lone-tab:pt-2.5 in-data-lone-tab:pr-4.5 ${body && expanded ? "" : "pb-2"}`}
    >
      <h2
        className={`shrink-0 break-words text-control font-semibold in-data-lone-tab:pr-12.5 ${expanded ? "" : "line-clamp-2"}`}
      >
        {linked(subject)}
      </h2>
      <div className="mt-1 flex shrink-0 items-baseline gap-3 text-muted-foreground">
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1">
          <Button
            variant="ghost"
            size="icon-xs"
            className="-my-1 -mr-2 -ml-1.5 self-center aria-expanded:bg-transparent"
            aria-controls={id}
            aria-expanded={expanded}
            aria-label="Details"
            onClick={() => setChoice({ match, expanded: !expanded })}
          >
            {expanded ? <IconChevronUp /> : <IconChevronDown />}
          </Button>
          <span className="min-w-0 break-words">
            {author.name}
            {expanded ? ` <${author.email}>` : ""}
          </span>
          <time className="tabular-nums" dateTime={author.date}>
            {formatDate(author.date, expanded)}
          </time>
          {recommitted &&
          (showsCommitDate ||
            (byAnother && committer.email !== webCommitterEmail)) ? (
            <span className="min-w-0 break-words">
              Committed{" "}
              {showsCommitDate ? (
                <time className="tabular-nums" dateTime={committer.date}>
                  {formatDate(committer.date, expanded)}
                </time>
              ) : null}
              {byAnother
                ? ` by ${committer.name}${expanded ? ` <${committer.email}>` : ""}`
                : ""}
            </span>
          ) : null}
          <CopyPill
            value={details.oid}
            className="rounded-control font-mono hover:text-foreground focus-visible:outline-1 focus-visible:outline-primary"
          >
            {expanded ? details.oid : details.oid.slice(0, 8)}
          </CopyPill>
          {base === undefined || !expanded ? null : (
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
        </div>
        {details.files.length > 1 ? (
          <LineCounts exact lines={changed} className="shrink-0 pr-0" />
        ) : null}
      </div>
      {body && expanded ? (
        <div className="-mr-3 mt-1 min-h-7 overflow-auto pr-3 pb-3 mask-b-from-[calc(100%-0.75rem)]">
          <p
            ref={bodyRef}
            className="max-w-[75ch] whitespace-pre-wrap break-words text-body text-foreground/85"
          >
            {linked(body)}
          </p>
        </div>
      ) : null}
    </header>
  );
}

function showInMessage(body: HTMLElement, wanted: string) {
  const found = columnsAsSearched(body.textContent, wanted).flatMap(
    (column) => textRange(body, column, column + wanted.length) ?? [],
  );
  CSS.highlights.set("message-match", new Highlight(...found));
  const [first] = found;
  for (const scroller of [
    body.parentElement,
    body.parentElement?.parentElement,
  ]) {
    if (scroller == null || first === undefined) continue;
    const { top, bottom } = first.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (top < view.top || bottom > view.bottom)
      scroller.scrollTop += top - view.top - scroller.clientHeight / 3;
  }
  return () => {
    CSS.highlights.delete("message-match");
  };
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
  const pullRequestLink = usePullRequestLink();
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
    if (part.startsWith("#")) {
      const url = pullRequestLink(Number(part.slice(1)));
      return url === undefined ? (
        part
      ) : (
        <a
          className={linkClass}
          href={url}
          key={key}
          rel="noreferrer noopener"
          target="_blank"
        >
          {part}
        </a>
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

function formatDate(value: string, exact: boolean) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return (exact ? exactDateFormat : dateFormat).format(date);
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
