import { IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { CommitInspection } from "#contracts/commit-inspection/commit-inspection.contract.ts";
import type { SignatureCheck } from "#contracts/signature-verification/signature-verification.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { CopyPill } from "#web/features/clipboard/copy-pill.tsx";
import { SignatureStatus } from "#web/features/signature-verification/signature-status.tsx";

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const fence = /^\s*```/;
const ownLine = /^\s*(\||#+\s|```)/;
const blockStart = /^(\s{4}|\t|\s*([-*+>]\s|\d+[.)]\s)|[A-Za-z][\w-]*: )/;

export function CommitMetadata({
  details,
  signature,
}: {
  readonly details: CommitInspection;
  readonly signature: SignatureCheck | undefined;
}) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const preview = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [subject, ...message] = details.message.trimEnd().split("\n");
  const body = reflowMessage(message.join("\n"));
  const lede = body.split(/\n\s*\n/, 1)[0] ?? "";
  const { author, committer } = details;
  const authored = formatDate(author.date);
  const committed = formatDate(committer.date);

  useLayoutEffect(() => {
    if (expanded) return;
    const elements = [title.current, preview.current].filter(
      (element) => element !== null,
    );
    const measure = () =>
      setClipped(
        elements.some(
          (element) => element.scrollHeight > element.clientHeight + 1,
        ),
      );
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <header
      id={id}
      className="max-h-[50%] shrink-0 overflow-auto border-border border-b px-4 py-3 text-meta"
    >
      <h2
        ref={title}
        className={`break-words text-control font-semibold ${expanded ? "" : "line-clamp-2"}`}
      >
        {subject}
      </h2>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground">
        <span className="min-w-0 break-words">{author.name}</span>
        <time className="tabular-nums" dateTime={author.date}>
          {authored}
        </time>
        {committed === authored ? null : (
          <span className="min-w-0 break-words">
            Committed{" "}
            <time className="tabular-nums" dateTime={committer.date}>
              {committed}
            </time>
            {committer.name === author.name ? "" : ` by ${committer.name}`}
          </span>
        )}
        <CopyPill
          value={details.oid}
          className="rounded-control font-mono hover:text-foreground focus-visible:outline-1 focus-visible:outline-primary"
        >
          {details.oid.slice(0, 8)}
        </CopyPill>
        <SignatureStatus result={signature} />
        {expanded || clipped || lede !== body ? (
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
        ) : null}
      </div>
      {body ? (
        <p
          ref={preview}
          className={`mt-2 whitespace-pre-wrap break-words text-body text-muted-foreground ${expanded ? "" : "line-clamp-2"}`}
        >
          {expanded ? body : lede}
        </p>
      ) : null}
    </header>
  );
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
