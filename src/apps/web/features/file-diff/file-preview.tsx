import { IconFileDiff } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import type { ChangeDiff } from "#contracts/repository-comparison/repository-comparison.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { FileIcon } from "#web/components/ui/file-icon.tsx";
import { contentUnchanged } from "#web/features/file-diff/diff-model.ts";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";
import type { DiffRead } from "#web/features/file-diff/hooks/use-diff-read.ts";
import { NotDownloaded } from "#web/features/large-files/large-files.tsx";
import { formatBytes } from "#web/lib/format-bytes.ts";

export function FilePreview({
  diff,
  read,
  preferences,
  previousPath = null,
  pathNote,
  headerActions,
}: {
  readonly diff: ChangeDiff;
  readonly read: DiffRead;
  readonly preferences: DiffPreferences;
  readonly previousPath?: string | null;
  readonly pathNote?: string | undefined;
  readonly headerActions?: ReactNode;
}) {
  const { kind, mime } = diff;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <FileHeader
        path={diff.path}
        previousPath={previousPath}
        note={pathNote}
        actions={headerActions}
      />
      {kind === "missing" ? (
        <NotDownloaded
          path={diff.path}
          bytes={Math.max(diff.beforeBytes, diff.afterBytes)}
          commits={diff.largeFileCommits ?? []}
        />
      ) : kind === "image" ? (
        <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 overflow-auto p-4">
          {(["before", "after"] as const).map((side) => (
            <ImageSide
              key={`${side}:${diff.revision}`}
              alt={`${side} ${diff.path}`}
              label={side === "before" ? "Before" : "After"}
              bytes={diff[`${side}Bytes`]}
              source={
                diff[side] === null ? null : `data:${mime};base64,${diff[side]}`
              }
            />
          ))}
        </div>
      ) : kind === "text" || kind === "partial" ? (
        <div className="p-4 text-body text-muted-foreground">
          {textNotes(diff, previousPath, preferences.hideWhitespace).map(
            (note) => (
              <p key={note}>{note}</p>
            ),
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-muted-foreground">
          <IconFileDiff aria-hidden="true" className="size-8" />
          <p className="text-body">{kindNotes[kind]}</p>
          {[...diffFacts(diff), ...sizeNotes(diff)].map((note) => (
            <p key={note} className="text-meta">
              {note}
            </p>
          ))}
          {diff.showable ? (
            <Button
              size="xs"
              variant="outline"
              disabled={read.loading}
              onClick={read.showWhole}
            >
              Show anyway
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

const kindNotes = {
  conflict: "Resolve this file's merge conflict before committing.",
  large: "This file is too large for an inline preview.",
  binary: "Binary file changed.",
  symlink: "Symbolic link changed.",
  submodule: "Submodule changed.",
};

export function FileHeader({
  path,
  previousPath,
  note,
  actions,
}: {
  readonly path: string;
  readonly previousPath: string | null;
  readonly note?: string | undefined;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-2 px-4 py-2 text-body">
      <FileIcon path={path} />
      <span className="min-w-0 break-all">
        {previousPath === null ? path : `${previousPath} → ${path}`}
      </span>
      {note === undefined ? null : (
        <span className="shrink-0 text-meta text-muted-foreground">{note}</span>
      )}
      {actions === undefined ? null : (
        <div className="ml-auto shrink-0">{actions}</div>
      )}
    </div>
  );
}

function ImageSide({
  alt,
  label,
  bytes,
  source,
}: {
  readonly alt: string;
  readonly label: string;
  readonly bytes: number;
  readonly source: string | null;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="min-w-0 text-meta text-muted-foreground">
      <figcaption className="mb-2">
        {source === null ? label : `${label} · ${formatBytes(bytes)}`}
      </figcaption>
      {source === null ? (
        <p>No file</p>
      ) : failed ? (
        <p>This file can't be read as an image.</p>
      ) : (
        <img
          alt={alt}
          src={source}
          className="max-w-full object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </figure>
  );
}

export function diffFacts({ mode, lineEndings }: ChangeDiff) {
  return [
    ...(mode ? [`Mode changed ${mode.before} → ${mode.after}`] : []),
    ...(lineEndings
      ? [`Line endings changed ${lineEndings.before} → ${lineEndings.after}`]
      : []),
  ];
}

function sizeNotes({ beforeBytes, afterBytes }: ChangeDiff) {
  if (beforeBytes === 0 && afterBytes === 0) return [];
  const [before, after] = [formatBytes(beforeBytes), formatBytes(afterBytes)];
  return [before === after ? after : `${before} → ${after}`];
}

function textNotes(
  diff: ChangeDiff,
  previousPath: string | null,
  hideWhitespace: boolean,
) {
  const facts = diffFacts(diff);
  const unknown = hideWhitespace && diff.kind === "partial";
  if (diff.kind === "text" && !diff.before && !diff.after)
    return [...facts, "Empty file"];
  if (contentUnchanged(diff) && !unknown)
    return previousPath === null
      ? facts.length > 0
        ? facts
        : ["File metadata changed"]
      : [...facts, "Content unchanged"];
  return facts.length > 0
    ? facts
    : [
        hideWhitespace
          ? "No changes besides whitespace"
          : "This diff could not be displayed",
      ];
}
