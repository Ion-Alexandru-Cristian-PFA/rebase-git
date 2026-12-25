import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import {
  newStashAction,
  type StashSelection,
  useStashCommands,
} from "#web/features/stashes/stashes.ts";
import type { WorkingChangesView } from "#web/features/working-changes/hooks/use-working-changes-view.ts";
import { changedFilesWanted } from "#web/features/working-changes/show-change.ts";
import { useWorktreeState } from "#web/platform/query/repository-scope.tsx";

export type NamingStash = ReturnType<typeof useNamingStash>;

export function useNamingStash(
  view: Pick<
    WorkingChangesView,
    "busy" | "changes" | "discardBlocked" | "loading" | "scope"
  >,
  writable: boolean,
) {
  const { changes, loading } = view;
  const [selection, setSelection] = useWorktreeState<
    StashSelection & Pick<RepositoryChanges, "head" | "checkout">
  >();
  const blocked =
    view.discardBlocked ?? (view.scope.amend ? "Amend is on" : undefined);
  if (
    selection !== undefined &&
    (blocked !== undefined ||
      (changes !== undefined &&
        !loading &&
        (changes.head !== selection.head ||
          changes.checkout !== selection.checkout)))
  )
    setSelection(undefined);
  const commands = useStashCommands();
  const start = (selection: StashSelection) => {
    if (changes === undefined) return;
    changedFilesWanted.emit();
    setSelection({
      ...selection,
      head: changes.head,
      checkout: changes.checkout,
    });
  };
  const ready =
    changes !== undefined &&
    writable &&
    !view.busy &&
    !loading &&
    blocked === undefined;
  const action = (label: string, selection: StashSelection | undefined) => ({
    ...newStashAction(selection, commands, start, blocked),
    id: label,
    label,
  });
  return {
    selection,
    blocked,
    commands,
    ready,
    start,
    action,
    everything: action("Stash all…", ready ? everythingIn(changes) : undefined),
    done: () => setSelection(undefined),
  };
}

function everythingIn({
  revision,
  staged,
  unstaged,
}: RepositoryChanges): StashSelection | undefined {
  const paths = [...new Set([...unstaged, ...staged].map(({ path }) => path))];
  if (paths.length === 0) return undefined;
  const section =
    staged.length === 0 ? "unstaged" : unstaged.length === 0 ? "staged" : "all";
  return { revision, section, paths };
}
