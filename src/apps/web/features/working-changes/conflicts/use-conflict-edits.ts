import type {
  MergeConflictRegion,
  MergeConflictResolution,
} from "@pierre/diffs";
import { useRef } from "react";
import {
  type ConflictExcerpt,
  type ConflictPath,
  RepositoryConflictsApi,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { conflictReason } from "#web/features/working-changes/conflicts/use-conflicts.ts";
import type {
  ConflictEdit,
  KeptLines,
} from "#web/features/working-changes/conflicts/use-merge-progress.ts";
import { answer, useCommand } from "#web/platform/query/use-command.ts";

export function useConflictEdits(input: ConflictPath) {
  const edit = useCommand(RepositoryConflictsApi.edit, {
    target: input,
    answers: (edited, { repositoryId, worktreePath, path }) => [
      answer(
        RepositoryConflictsApi.document,
        { repositoryId, worktreePath, path },
        edited,
      ),
    ],
  });
  const errorToast = useErrorToast();
  const busy = useRef(false);
  const run = async (revision: string, change: ConflictEdit) => {
    const result = await edit
      .run({ path: input.path, revision, ...change })
      .finally(() => {
        busy.current = false;
      });
    if (result._tag !== "Ok" && conflictReason(result) === "Stale")
      errorToast.show("resolveConflict", "The file changed on disk.");
    else errorToast.failure("resolveConflict", result);
    return result._tag === "Ok" ? result.value.file.revision : undefined;
  };
  return {
    running: edit.running,
    apply: (revision: string, change: ConflictEdit) => {
      if (busy.current) return null;
      busy.current = true;
      return run(revision, change);
    },
  };
}

export interface TextEdit {
  readonly edit: ConflictEdit;
  readonly undo: ConflictEdit;
  readonly kept: readonly KeptLines[];
}

export function handEdit(
  { line, text: original }: ConflictExcerpt,
  text: string,
): TextEdit | null {
  const before = lines(original);
  const eol = before.some((entry) => entry.endsWith("\r\n")) ? "\r\n" : "\n";
  const endsInFile = !original.endsWith("\n");
  const after = lines(
    endsInFile || text === "" || text.endsWith("\n") ? text : `${text}\n`,
  ).map((entry) => entry.replace(/\r?\n$/, eol));
  const same = (left: string | undefined, right: string | undefined) =>
    left?.replace(/\r?\n$/, "\n") === right?.replace(/\r?\n$/, "\n");
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && same(before[start], after[start])) start += 1;
  let end = 0;
  while (end < shorter - start && same(before.at(-1 - end), after.at(-1 - end)))
    end += 1;
  const removed = before.slice(start, before.length - end);
  const added = after.slice(start, after.length - end);
  if (removed.length === 0 && added.length === 0) return null;
  const first = line + start;
  return {
    edit: { line: first, count: removed.length, text: added.join("") },
    undo: { line: first, count: added.length, text: removed.join("") },
    kept: [],
  };
}

export function keptAfter(
  kept: readonly KeptLines[],
  { edit: { line, count, text }, kept: added }: TextEdit,
): readonly KeptLines[] {
  const moved = lines(text).length - count;
  return [
    ...kept.flatMap((range) =>
      range.line >= line + count
        ? [{ ...range, line: range.line + moved }]
        : range.line + range.count <= line
          ? [range]
          : [],
    ),
    ...added,
  ];
}

export function editedExcerpt(
  excerpts: readonly ConflictExcerpt[],
  { line, count }: ConflictEdit,
) {
  return excerpts.findIndex(
    (excerpt) =>
      line >= excerpt.line &&
      line + count <= excerpt.line + lines(excerpt.text).length,
  );
}

export function editExcerpts(
  excerpts: readonly ConflictExcerpt[],
  edit: ConflictEdit,
) {
  const { line, count, text } = edit;
  const edited = editedExcerpt(excerpts, edit);
  if (edited < 0) return undefined;
  const moved = lines(text).length - count;
  return excerpts.map((excerpt, index): ConflictExcerpt => {
    if (index < edited) return excerpt;
    if (index > edited) return { ...excerpt, line: excerpt.line + moved };
    const kept = lines(excerpt.text);
    kept.splice(line - excerpt.line, count, text);
    return { ...excerpt, text: kept.join("") };
  });
}

function lines(text: string) {
  return text === "" ? [] : text.split(/(?<=\n)/);
}

export function resolutionEdit(
  excerpt: ConflictExcerpt,
  conflict: MergeConflictRegion,
  resolution: MergeConflictResolution,
): TextEdit {
  const text = lines(excerpt.text);
  const block = text.slice(conflict.startLineIndex, conflict.endLineIndex + 1);
  const current = text.slice(
    conflict.startLineIndex + 1,
    conflict.baseMarkerLineIndex ?? conflict.separatorLineIndex,
  );
  const incoming = text.slice(
    conflict.separatorLineIndex + 1,
    conflict.endLineIndex,
  );
  const kept =
    resolution === "current"
      ? current
      : resolution === "incoming"
        ? incoming
        : [...current, ...incoming];
  const line = excerpt.line + conflict.startLineIndex;
  const keptCurrent = resolution === "incoming" ? 0 : current.length;
  return {
    edit: { line, count: block.length, text: kept.join("") },
    undo: { line, count: kept.length, text: block.join("") },
    kept: [
      { line, count: keptCurrent, side: "current" as const },
      {
        line: line + keptCurrent,
        count: kept.length - keptCurrent,
        side: "incoming" as const,
      },
    ].filter(({ count }) => count > 0),
  };
}
