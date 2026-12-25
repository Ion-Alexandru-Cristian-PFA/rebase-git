import { type Listed, useCommands } from "#web/features/commands/commands.ts";
import { fileName } from "#web/features/file-diff/file-row-name.tsx";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import { useNewestUndo } from "#web/features/notifications/undo.ts";
import { useOperationInProgress } from "#web/features/operation-recovery/use-operation.ts";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import { isUnborn, useActiveHead } from "#web/features/refs/repository-refs.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  isStashInput,
  useStashCommands,
  useStashes,
} from "#web/features/stashes/stashes.ts";
import { useChangedFileCount } from "#web/features/working-changes/hooks/use-working-changes.ts";
import { commitSubjectId } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { useWorkspacePanel } from "#web/features/workspace-panel/workspace-panel-provider.tsx";
import { focusWhenShown } from "#web/lib/focus.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

export function useWorkspaceCommands({
  enabled,
  reset,
  committing,
  showAllBranches,
  showCurrentBranch,
}: {
  readonly enabled: boolean;
  readonly reset: Pick<ResetActions, "undoCommitFor" | "headSubject">;
  readonly committing: boolean;
  readonly showAllBranches: (() => void) | undefined;
  readonly showCurrentBranch: (() => void) | undefined;
}) {
  const head = useActiveHead();
  const { writable = false, worktreePath = "" } = useRepositoryScope() ?? {};
  const pathActions = usePathActions(worktreePath);
  const { dispatch, state: panel } = useWorkspacePanel();
  const oid =
    head === undefined || isUnborn(head.commit) ? undefined : head.commit;
  const changedFiles = useChangedFileCount() ?? 0;
  const inProgress = useOperationInProgress();
  useCommands("commit", () =>
    !enabled ||
    committing ||
    !writable ||
    changedFiles === 0 ||
    inProgress !== undefined
      ? []
      : [
          {
            id: "submit",
            label: "Commit…",
            enabled: true,
            run: () => {
              dispatch({ type: "open", kind: "changes" });
              focusWhenShown(() => document.getElementById(commitSubjectId));
            },
          },
        ],
  );
  const recovery = useNewestUndo();
  useCommands(
    "commit",
    () =>
      recovery?.title === undefined
        ? []
        : [
            {
              id: "undo",
              label: "Undo",
              detail: recovery.title,
              enabled: true,
              keys: shortcutKeys("undo"),
              target: String(recovery.at),
              takesFocus: false,
              run: recovery.run,
            },
          ],
    { last: true },
  );
  useCommands(
    "commit",
    () => {
      const undo =
        !enabled || oid === undefined ? undefined : reset.undoCommitFor(oid);
      return undo === undefined
        ? []
        : [
            {
              ...undo,
              also: "uncommit",
              typedWords: 2,
              related: "reset",
              label: `Undo commit ${oid?.slice(0, 8)}`,
              ...(oid === undefined ? {} : { code: oid.slice(0, 8) }),
              detail: reset.headSubject && (
                <span className="block truncate text-left">
                  {reset.headSubject}
                </span>
              ),
              target: `${head?.branch}@${oid}`,
              takesFocus: false,
            },
          ];
    },
    { last: true },
  );
  const saved = useStashes();
  const shown =
    panel.open && panel.active ? panel.inputs?.[panel.active] : undefined;
  const stash =
    (isStashInput(shown)
      ? saved.find(({ oid }) => oid === shown.oid)
      : undefined) ?? saved[0];
  const sameName = saved.filter(({ name }) => name === stash?.name).length > 1;
  const stashes = useStashCommands();
  useCommands(
    "stash",
    () => {
      if (!enabled || stash === undefined) return [];
      return stashes.actionsFor(stash).flatMap((action): readonly Listed[] => {
        if (action.id !== "apply" && action.id !== "pop") return [];
        const named = (how: string) => `${action.label}${how} “${stash.name}”`;
        const elsewhere = head?.branch !== stash.branch;
        const listed = {
          related: "unstash",
          detail:
            sameName || elsewhere ? (
              <>
                {sameName ? sha(stash.oid) : null}
                {sameName && elsewhere ? " " : null}
                {elsewhere ? `to ${head?.branch ?? "detached HEAD"}` : null}
              </>
            ) : undefined,
          target: `${stash.oid} ${head?.branch}@${head?.commit}`,
          takesFocus: false,
        };
        return (
          action.submenu?.actions.map((choice) => ({
            ...choice,
            ...listed,
            label: named(
              choice.id === `${action.id}.index`
                ? " with staging"
                : " as unstaged",
            ),
          })) ?? [{ ...action, ...listed, label: named("") }]
        );
      });
    },
    { last: true },
  );
  useCommands(
    "stash",
    () =>
      enabled
        ? saved.map(({ branch, name, oid }) => ({
            id: `workspace.stash.${oid}`,
            label: `Open stash “${name}”`,
            also: `${name} ${branch ?? ""}`,
            detail: (
              <>
                {branch} {sha(oid)}
              </>
            ),
            searched: true,
            target: oid,
            enabled: true,
            run: () =>
              dispatch({
                type: "open",
                kind: "stash",
                input: { _tag: "Stash", oid },
              }),
          }))
        : [],
    { last: true },
  );
  useCommands("branch", () =>
    !enabled || oid === undefined || !writable
      ? []
      : (["branch", "tag"] as const).map((kind) => ({
          id: `workspace.${kind}`,
          label: `Create ${kind}…`,
          also: "new",
          detail: sha(oid),
          target: oid,
          enabled: true,
          run: () => {
            refIntents.emit({ _tag: "DraftRef", kind, oid });
          },
        })),
  );
  useCommands("view", () =>
    !enabled
      ? []
      : [
          ...(showAllBranches === undefined
            ? []
            : [
                {
                  id: "workspace.allBranches",
                  label: "Show all branches in the graph",
                  enabled: true,
                  takesFocus: false,
                  run: showAllBranches,
                },
              ]),
          ...(showCurrentBranch === undefined
            ? []
            : [
                {
                  id: "workspace.currentBranch",
                  label: "Show current branch in the graph",
                  enabled: true,
                  takesFocus: false,
                  run: showCurrentBranch,
                },
              ]),
          ...pathActions([""], true)
            .filter(({ id }) => id === "openInEditor")
            .map((action) => ({
              ...action,
              id: "workspace.editor",
              detail: fileName(worktreePath),
            })),
          {
            id: "workspace.files",
            label: "Browse worktree files",
            also: "files",
            enabled: true,
            run: () => dispatch({ type: "open", kind: "files" }),
          },
          {
            id: "workspace.reflog",
            label: "Open reflog",
            also: "reflog",
            enabled: true,
            run: () => dispatch({ type: "open", kind: "reflog" }),
          },
        ],
  );
}

function sha(oid: string) {
  return <span className="font-mono">{oid.slice(0, 8)}</span>;
}
