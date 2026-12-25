import { useState } from "react";
import type {
  ConflictDocument,
  ConflictExcerpt,
} from "#contracts/repository-conflicts/repository-conflicts.contract.ts";

export interface ConflictEdit {
  readonly line: number;
  readonly count: number;
  readonly text: string;
}

export interface KeptLines extends Pick<ConflictEdit, "line" | "count"> {
  readonly side: "current" | "incoming";
}

export interface MergeStep {
  readonly undo: ConflictEdit;
  readonly kept: readonly KeptLines[];
}

export interface MergeProgress {
  readonly total: number;
  readonly revision: string;
  readonly steps: readonly MergeStep[];
  readonly kept: readonly KeptLines[];
  readonly excerpts?: readonly ConflictExcerpt[] | undefined;
}

export interface ConflictDraft {
  readonly original: string;
  readonly twin: number;
  readonly twins: number;
  readonly line: number;
  readonly text: string;
}

export function useMergeProgress(
  conflicted: readonly string[],
  document: ConflictDocument | undefined,
  paused: boolean,
) {
  const [files, setFiles] = useState<ReadonlyMap<string, MergeProgress>>(
    new Map(),
  );
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ConflictDraft>>(
    new Map(),
  );
  const open = [...files].filter(([path]) => conflicted.includes(path));
  if (open.length < files.size) setFiles(new Map(open));
  const keepsLost = paused || conflicted.length > 0;
  const editing = [...drafts].filter(
    ([path, { text, original }]) =>
      conflicted.includes(path) || (keepsLost && text !== original),
  );
  if (editing.length < drafts.size) setDrafts(new Map(editing));
  const shown = document?.file;
  const past = shown && files.get(shown.path);
  if (
    shown !== undefined &&
    conflicted.includes(shown.path) &&
    shown.openRegions > (past?.total ?? 0)
  )
    setFiles(
      new Map(open).set(shown.path, {
        revision: shown.revision,
        steps: [],
        kept: [],
        ...past,
        total: shown.openRegions,
      }),
    );
  return {
    of: (path: string) => files.get(path),
    draft: (path: string) => drafts.get(path),
    lost: editing.filter(([path]) => !conflicted.includes(path)),
    setDraft: (path: string, draft: ConflictDraft | undefined) =>
      setDrafts((current) => {
        const next = new Map(current);
        if (draft === undefined) next.delete(path);
        else next.set(path, draft);
        return next;
      }),
    record: (
      path: string,
      revision: string,
      excerpts: readonly ConflictExcerpt[] | undefined,
      next: (
        past: MergeProgress | undefined,
      ) => Pick<MergeProgress, "steps" | "kept">,
    ) =>
      setFiles((current) => {
        const past = current.get(path);
        return new Map(current).set(path, {
          total: past?.total ?? 0,
          revision,
          excerpts,
          ...next(past),
        });
      }),
  };
}
