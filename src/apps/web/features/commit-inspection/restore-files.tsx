import { useState } from "react";
import {
  type CommitInspection,
  CommitInspectionApi,
  maximumRestorePaths,
  type RestoreFiles,
  type RestoreOverwrites,
  type RestoreSource,
} from "#contracts/commit-inspection/commit-inspection.contract.ts";
import {
  type DiscardedChanges,
  RepositoryChangesApi,
} from "#contracts/repository-changes/repository-changes.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { ConfirmNotice } from "#web/features/notifications/persistent-notification.tsx";
import {
  type CommandTarget,
  useCommand,
} from "#web/platform/query/use-command.ts";

export interface RestorePreview {
  readonly source: RestoreSource;
  readonly path: string;
}

type RestoreRequest = Pick<
  RestoreFiles,
  "oid" | "parentOid" | "source" | "paths"
>;

interface PendingRestore {
  readonly request: RestoreRequest;
  readonly restored: string;
  readonly failure: RestoreOverwrites;
}

export interface RestoreActions {
  readonly actionsFor: (
    paths: readonly string[],
    anchor: string,
  ) => readonly Action[];
  readonly preview: RestorePreview | undefined;
  readonly endPreview: () => void;
  readonly pending: PendingRestore | undefined;
  readonly running: boolean;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

const sources: readonly {
  readonly source: RestoreSource;
  readonly label: string;
}[] = [
  { source: "commit", label: "This commit" },
  { source: "parent", label: "Before this commit" },
];
export type RestoreSubject = Pick<
  CommitInspection,
  "oid" | "parentOid" | "files"
>;

export function useRestoreFiles(
  target: CommandTarget,
  details: RestoreSubject | undefined,
  writable: boolean,
): RestoreActions {
  const command = useCommand(CommitInspectionApi.restore, { target });
  const undoRestore = useCommand(RepositoryChangesApi.undoDiscard, { target });
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const [preview, setPreview] = useState<RestorePreview>();
  const [pending, setPending] = useState<PendingRestore>();
  if (pending !== undefined && pending.request.oid !== details?.oid)
    setPending(undefined);

  const undo = async (discarded: DiscardedChanges) =>
    errorToast.failure(
      "undoRestore",
      await undoRestore.run({ amend: false, discarded }),
    );
  const run = async (
    request: RestoreRequest,
    restored: string,
    overwrite?: string,
  ) => {
    const result = await command.run({
      ...request,
      ...(overwrite === undefined ? {} : { overwrite }),
    });
    const failure = result._tag === "Rejected" ? result.failure : undefined;
    setPending(
      failure?._tag === "RestoreOverwrites"
        ? { request, restored, failure }
        : undefined,
    );
    if (failure?._tag === "RestoreOverwrites") return;
    if (result._tag !== "Ok") return errorToast.failure("restore", result);
    const discarded = result.value;
    if (discarded === null)
      statusToast.success("restore", `${restored} already had this version`);
    else
      statusToast.success(
        "restore",
        `Restored ${restored}`,
        () => void undo(discarded),
      );
  };

  const actionsFor = (paths: readonly string[], anchor: string) => {
    if (!writable || details === undefined) return [];
    const selected = new Set(paths);
    const files = details.files
      .filter((file) => selected.has(file.path))
      .flatMap((file) =>
        file.previousPath === null
          ? [file.path]
          : [file.path, file.previousPath],
      );
    if (files.length === 0) return [];
    const [first = anchor, ...others] = paths;
    const restored =
      others.length === 0
        ? fileName(first)
        : `${paths.length.toLocaleString()} files`;
    const reason =
      files.length > maximumRestorePaths
        ? `Over ${maximumRestorePaths.toLocaleString()} files`
        : command.running
          ? "Restoring…"
          : undefined;
    const highlight = (source: RestoreSource) => (highlighted: boolean) =>
      setPreview((current) =>
        highlighted
          ? { source, path: anchor }
          : current?.source === source && current.path === anchor
            ? undefined
            : current,
      );
    const choices = sources
      .filter(({ source }) => source === "commit" || details.parentOid !== null)
      .map(
        ({ source, label }): Action => ({
          id: `restore.${source}`,
          label,
          enabled: reason === undefined,
          ...(reason === undefined ? {} : { reason }),
          onHighlight: highlight(source),
          run: () =>
            void run(
              {
                oid: details.oid,
                ...(details.parentOid === null
                  ? {}
                  : { parentOid: details.parentOid }),
                source,
                paths: files,
              },
              restored,
            ),
        }),
      );
    const [only] = choices;
    return choices.length === 1 && only !== undefined
      ? [{ ...only, id: "restore", label: "Restore" }]
      : [submenu({ id: "restore", label: "Restore" }, choices)];
  };

  return {
    actionsFor,
    preview,
    endPreview: () => setPreview(undefined),
    pending,
    running: command.running,
    confirm: () => {
      if (pending !== undefined)
        void run(
          pending.request,
          pending.restored,
          pending.failure.fingerprint,
        );
    },
    cancel: () => setPending(undefined),
  };
}

export function RestoreConfirmation({
  restore,
}: {
  readonly restore: RestoreActions;
}) {
  const { pending } = restore;
  if (pending === undefined) return null;
  const { oid, parentOid, source } = pending.request;
  const { paths, count, fingerprint } = pending.failure;
  const from = source === "parent" ? parentOid : oid;
  return (
    <ConfirmNotice
      notice="restore"
      action="Replace and restore"
      busy={restore.running ? "Restoring" : undefined}
      key={fingerprint}
      onCancel={restore.cancel}
      onConfirm={restore.confirm}
      title={
        count === 1
          ? `Replace uncommitted edits in ${paths[0]}?`
          : `Replace uncommitted edits in ${count} files?`
      }
    >
      <p>
        Restores from commit {from?.slice(0, 8)}. Your edits will be lost.
        Staged changes stay.
      </p>
    </ConfirmNotice>
  );
}
