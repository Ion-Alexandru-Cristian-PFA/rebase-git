import type {
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import type { BranchesSidebarFolderRow } from "#web/features/branches-sidebar/branch-tree.ts";
import {
  type BranchesSidebarSectionRow,
  localBranchesSectionId,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import {
  type RefActionHandlers,
  selectedRefActions,
} from "#web/features/refs/ref-actions.ts";
import type { StartPoint } from "#web/features/refs/ref-kinds.ts";

interface SectionActionContext {
  readonly refs: RepositoryRefs;
  readonly writable: boolean;
  readonly start: StartPoint | undefined;
  readonly fetching: boolean | undefined;
  readonly fetch: (remote: string) => void;
  readonly refsIn: (
    folder: BranchesSidebarFolderRow,
  ) => readonly RepositoryRefTarget[];
  readonly handlers: Pick<
    RefActionHandlers,
    "copyNames" | "editing" | "pushTags" | "settle"
  >;
}

export function sectionActions(
  row: BranchesSidebarSectionRow | BranchesSidebarFolderRow,
  context: SectionActionContext,
): readonly Action[] {
  if (row.kind === "folder")
    return [
      ...(row.sectionId === localBranchesSectionId
        ? [draftAction("branch", context, row.path)]
        : []),
      ...folderDeletion(row, context),
    ];
  switch (row.scope) {
    case "local":
      return [draftAction("branch", context)];
    case "tags":
      return [draftAction("tag", context)];
    case "remote":
      return [fetchAction(row.title, context)];
    default:
      return [];
  }
}

function draftAction(
  kind: "branch" | "tag",
  { start, writable, handlers }: SectionActionContext,
  folder?: string,
): Action {
  const reason = !writable
    ? "Read only"
    : start === undefined
      ? "No commits yet"
      : undefined;
  return {
    id: kind === "branch" ? "newBranch" : "newTag",
    label: folder === undefined ? `New ${kind}…` : `New ${kind} in ${folder}…`,
    group: "edit",
    enabled: reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    run: () => {
      if (start !== undefined)
        handlers.editing.draft(kind, {
          ...start,
          name: folder === undefined ? "" : `${folder}/`,
        });
    },
  };
}

function fetchAction(
  remote: string,
  { fetching, fetch }: SectionActionContext,
): Action {
  const reason =
    fetching === undefined ? "Unavailable" : fetching ? "Fetching" : undefined;
  return {
    id: "fetch",
    label: "Fetch",
    enabled: reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    run: () => fetch(remote),
  };
}

function folderDeletion(
  row: BranchesSidebarFolderRow,
  { refs, refsIn, writable, handlers }: SectionActionContext,
): readonly Action[] {
  const { editing } = handlers;
  return selectedRefActions(
    refsIn(row),
    refs,
    { writable },
    {
      ...handlers,
      editing: {
        ...editing,
        deletion: {
          request: (deletion) =>
            editing.deletion.request(
              deletion.kind === "branch"
                ? { ...deletion, ask: true }
                : deletion,
            ),
        },
      },
    },
  ).filter(({ group, id }) => group === "delete" && id !== "settle");
}
