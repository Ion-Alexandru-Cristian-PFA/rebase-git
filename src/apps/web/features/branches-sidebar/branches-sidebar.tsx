import { IconListTree } from "@tabler/icons-react";
import {
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { BranchSettlingApi } from "#contracts/branch-settling/branch-settling.contract.ts";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { RepositoryRefTarget } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { WorktreeStart } from "#contracts/repository-worktrees/repository-worktrees.contract.ts";
import {
  type Action,
  everyAction,
  keyAction,
  runAction,
  runKeyAction,
} from "#web/components/ui/action-menu.tsx";
import {
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { IconToggles } from "#web/components/ui/icon-switch.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import {
  useBranchDetails,
  useBranchGrouping,
} from "#web/features/branch-details/branch-grouping.ts";
import { DetailedRowFrame } from "#web/features/branch-details/detailed-row.tsx";
import { groupId } from "#web/features/branch-details/detailed-rows.ts";
import {
  GroupNameField,
  GroupRow,
} from "#web/features/branch-details/group-row.tsx";
import {
  BranchCard,
  branchCardTriggerId,
  createBranchCardHandle,
} from "#web/features/branches-sidebar/branch-card.tsx";
import {
  isTreeKey,
  treeKeyAction,
} from "#web/features/branches-sidebar/branches-sidebar-keyboard.ts";
import {
  asideRow,
  DetachedRow,
  focusedRow,
  RefRow,
  rowElementId,
  SectionRow,
} from "#web/features/branches-sidebar/branches-sidebar-rows.tsx";
import {
  type BranchesSidebarExpandableRow,
  type BranchesSidebarItem,
  type BranchesSidebarRefRow,
  type BranchesSidebarRow,
  branchesSidebarItems,
  buildBranchesSidebarRows,
  currentRefRowId,
  filterTargetRowId,
  isSettledRowId,
  localBranchesSectionId,
  refFolderIds,
  refRowId,
  refSectionId,
  rowHeight,
  rowIndent,
  settledSectionId,
  stashesSectionId,
  stashRowId,
  stepRow,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import {
  type DockedSections,
  DockedTree,
} from "#web/features/branches-sidebar/docked-tree.tsx";
import {
  nextRowOfKind,
  type RefSelectionMode,
  sectionRefRowIds,
  selectRefRows,
} from "#web/features/branches-sidebar/row-selection.ts";
import { sectionActions } from "#web/features/branches-sidebar/section-actions.ts";
import { SidebarStatus } from "#web/features/branches-sidebar/sidebar-status.tsx";
import {
  BranchesSidebarFilter,
  BranchesViewMenu,
  useBranchesSidebarView,
  useOpenRows,
} from "#web/features/branches-sidebar/sidebar-view-controls.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import {
  useErrorToast,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import type { PullRequests } from "#web/features/pull-requests/pull-requests.tsx";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import { NewBranchDialog } from "#web/features/refs/new-branch-dialog.tsx";
import {
  type RefAction,
  type RefActionRow,
  refActions,
  selectedRefActions,
} from "#web/features/refs/ref-actions.ts";
import { useRefActivation } from "#web/features/refs/ref-activation.ts";
import { isBeingDeleted } from "#web/features/refs/ref-deletion.ts";
import { useRefEditing } from "#web/features/refs/ref-editing.ts";
import { RefEditingStatus } from "#web/features/refs/ref-editing-status.tsx";
import { refIntents } from "#web/features/refs/ref-intents.ts";
import {
  commitStartPoint,
  type RefKind,
  type StartPoint,
} from "#web/features/refs/ref-kinds.ts";
import { RefEditField } from "#web/features/refs/ref-name-field.tsx";
import {
  activeHead,
  headLabel,
  headStartPoint,
  mainWorktreePath,
  refSource,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { TagDetails } from "#web/features/refs/tag-details.tsx";
import {
  TagPushConfirmation,
  useTagPush,
} from "#web/features/refs/tag-push.tsx";
import { usePush } from "#web/features/remote-sync/push.tsx";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import { StashRow } from "#web/features/stashes/stash-sidebar.tsx";
import {
  savedStashes,
  useStashCommands,
  useStashes,
} from "#web/features/stashes/stashes.ts";
import { useChangedFileCount } from "#web/features/working-changes/hooks/use-working-changes.ts";
import { NewWorktreeDialog } from "#web/features/worktrees/new-worktree-dialog.tsx";
import {
  useWorktreeRemoval,
  WorktreeRemovalConfirmation,
} from "#web/features/worktrees/worktree-removal.tsx";
import {
  useNewWorktree,
  useWorktreeStatus,
} from "#web/features/worktrees/worktrees.ts";
import { isPressed } from "#web/lib/keys.ts";
import { useListener } from "#web/lib/listener-bus.ts";
import { cn } from "#web/lib/utils.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

const noPullRequests: readonly PullRequest[] = [];
const noSelectedRows: ReadonlySet<string> = new Set();

export function BranchesSidebar({
  history,
  merge,
  pullRequests,
  rebase,
  reset,
  compare,
  onBranchRenamed,
  onToggleHistoryRef,
  onShowReflog,
  onOpenCommit,
  onOpenStash,
  stashShown,
  onShowTip,
  removableHistoryRefKeys,
  selectedHistoryRefKeys,
}: {
  readonly history: Pick<RepositoryHistory, "ask"> | undefined;
  readonly merge: MergeActions;
  readonly pullRequests: PullRequests;
  readonly rebase: Pick<RebaseActions, "actionFor" | "inspect">;
  readonly reset: Pick<ResetActions, "actionFor">;
  readonly compare: Pick<CompareActions, "actionFor">;
  readonly onBranchRenamed: (rename: {
    readonly name: string;
    readonly newName: string;
  }) => void;
  readonly onToggleHistoryRef: (target: RepositoryRefTarget) => void;
  readonly onShowReflog: (branch: string) => void;
  readonly onOpenCommit: (oid: string) => void;
  readonly onOpenStash: (oid: string) => void;
  readonly stashShown: boolean;
  readonly onShowTip: (oid: string, how: "opened" | "followed") => void;
  readonly removableHistoryRefKeys: ReadonlySet<string>;
  readonly selectedHistoryRefKeys: ReadonlySet<string>;
}): JSX.Element {
  const activeWorktreePath = useRepositoryScope()?.worktreePath ?? "";
  const repositoryRefs = useScopedRepositoryRefs();
  const activation = useRefActivation(repositoryRefs);
  const checkoutBlocked = useOperationInProgress();
  const pull = usePull();
  const push = usePush(pull);
  const tagPush = useTagPush();
  const stashes = useStashes();
  const currentBranch = useCurrentBranch().name;
  const stashCommands = useStashCommands();
  const settling = useCommand(BranchSettlingApi.settle);
  const errorToast = useErrorToast();
  const statusToast = useStatusToast();
  const settle = async (names: readonly string[], settled: boolean) => {
    const result = await settling.run({ names, settled });
    if (result._tag !== "Ok") {
      errorToast.failure("settleBranches", result);
      return;
    }
    const moved =
      names.length === 1
        ? names[0]
        : `${names.length.toLocaleString()} branches`;
    statusToast.success(
      "settleBranches",
      settled ? `Moved ${moved} to Settled` : `Moved ${moved} back to Local`,
      () => void settle(names, !settled),
    );
  };
  const [selectedRows, setSelectedRows] = useState(noSelectedRows);
  const [query, setQuery] = useState("");
  const filterQuery = useDeferredValue(query);
  const openRows = useOpenRows();
  const { sections: expandedSections } = openRows;
  const currentFolders = useMemo(
    () =>
      currentBranch === undefined
        ? []
        : refFolderIds(localBranchesSectionId, currentBranch),
    [currentBranch],
  );
  const expandedFolders = useMemo(
    () =>
      new Map([
        ...currentFolders.map((id) => [id, true] as const),
        ...openRows.folders,
      ]),
    [currentFolders, openRows.folders],
  );
  const keepCurrentFoldersOpen = useEffectEvent(() => {
    const untouched = currentFolders.filter((id) => !openRows.folders.has(id));
    if (untouched.length > 0) openRows.setFolders(untouched, true);
  });
  useEffect(() => {
    if (currentFolders.length > 0) keepCurrentFoldersOpen();
  }, [currentFolders]);
  const [savedView, setView] = useBranchesSidebarView();
  const details = useBranchDetails(savedView === "details");
  const view = savedView === "details" && !details.offered ? "tree" : savedView;
  const worktreeStatus = useWorktreeStatus(details.data !== undefined).data;
  const changedHere = useChangedFileCount(details.data !== undefined);
  const changesIn = (path: string | undefined) => {
    if (path === activeWorktreePath) return changedHere;
    const counts = worktreeStatus?.worktrees.find(
      (worktree) => worktree.path === path,
    );
    return counts === undefined ? 0 : counts.staged + counts.unstaged;
  };
  const [chosenRowId, setChosenRowId] = useState<string>();
  const [branchCard] = useState(createBranchCardHandle);
  const [linking, setLinking] = useState<string>();
  const treeRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const sectionsRef = useRef<DockedSections>(null);
  const selectionAnchor = useRef<string>(undefined);
  const refs = repositoryRefs.refs;
  const onSelectRef = activation.select;
  const rowsMatching = useCallback(
    (text: string, as = view) =>
      refs === undefined
        ? []
        : buildBranchesSidebarRows(
            refs,
            activeWorktreePath,
            expandedSections,
            text,
            {
              view: as,
              folders: expandedFolders,
              details:
                details.data === undefined
                  ? undefined
                  : { data: details.data, groups: details.groups },
            },
            stashes,
            currentBranch,
          ),
    [
      activeWorktreePath,
      currentBranch,
      expandedSections,
      expandedFolders,
      details.data,
      details.groups,
      refs,
      stashes,
      view,
    ],
  );
  const rows = useMemo(
    () => rowsMatching(filterQuery),
    [filterQuery, rowsMatching],
  );
  const filterTarget = (shown: readonly BranchesSidebarRow[], text: string) =>
    refs === undefined || chosenRowId !== undefined
      ? undefined
      : filterTargetRowId(shown, refs, activeWorktreePath, text);
  const targetRowId = filterTarget(rows, filterQuery);
  const activeRowId = chosenRowId ?? targetRowId;
  const focusTree = () => treeRef.current?.focus();
  const reveal = (kind: RefKind, name: string, replacedRowId?: string) => {
    const sectionId = isSettledRowId(replacedRowId)
      ? settledSectionId
      : refSectionId(kind);
    openRows.setSection(sectionId, true);
    openRows.setFolders(
      details.data === undefined || sectionId !== localBranchesSectionId
        ? refFolderIds(sectionId, name)
        : details.data.branches.flatMap((branch) =>
            branch.name === name && branch.group !== undefined
              ? [groupId(branch.group)]
              : [],
          ),
      true,
    );
    setChosenRowId(refRowId(sectionId, name));
    treeRef.current?.focus();
  };
  const worktreeRemoval = useWorktreeRemoval(refs, focusTree);
  const refEditing = useRefEditing({
    removeWorktree: worktreeRemoval.remove,
    refs,
    focusTree,
    reveal,
    onCreated: (name) => {
      activation.select({ _tag: "LocalBranch", name });
    },
    onRenamed: onBranchRenamed,
  });
  const newWorktree = useNewWorktree();
  const [askedWorktree, setAskedWorktree] = useState<WorktreeStart>();
  const closeWorktreeDialog = () => {
    setAskedWorktree(undefined);
    focusTree();
  };
  const deletion = refEditing.deletion.pending?.deletion;
  const deleting = (target: RepositoryRefTarget) =>
    deletion !== undefined && isBeingDeleted(deletion, target);
  const editing = {
    ...refEditing,
    draft: (kind: RefKind, startPoint: StartPoint) => {
      openRows.setSection(refSectionId(kind), true);
      refEditing.draft(kind, startPoint);
    },
  };
  const grouping = useBranchGrouping({
    ...(details.data === undefined ? {} : { data: details.data }),
    groups: details.groups,
    expand: (id) => openRows.setFolders([id], true),
    onDone: focusTree,
    writable: editing.writable,
  });
  const edit = editing.edit;
  const editedRowId =
    grouping.edit?.rowId ??
    (edit === undefined || edit.kind === "create" ? undefined : edit.rowId);
  const newBranch =
    edit?.kind === "create" && edit.ref === "branch" ? edit : undefined;
  const draftSectionId =
    edit?.kind === "create" && edit.ref === "tag"
      ? refSectionId("tag")
      : undefined;
  const detailsRowId = rows.find(
    (row) =>
      row.id === chosenRowId && row.kind === "ref" && row.target._tag === "Tag",
  )?.id;
  const head =
    refs === undefined ? undefined : activeHead(refs, activeWorktreePath);
  const detachedLabel =
    head === undefined || currentBranch !== undefined || filterQuery !== ""
      ? undefined
      : headLabel(head);
  const items = useMemo(
    () =>
      branchesSidebarItems(rows, draftSectionId, detailsRowId, detachedLabel),
    [rows, draftSectionId, detailsRowId, detachedLabel],
  );
  const lastShown = useRef<{ rows: typeof rows; index: number }>(undefined);
  useEffect(() => {
    const index = rows.findIndex((row) => row.id === activeRowId);
    if (index >= 0) lastShown.current = { rows, index };
    else if (activeRowId !== undefined) {
      setChosenRowId(rowNearest(lastShown.current, rows));
      if (document.activeElement === document.body) treeRef.current?.focus();
    }
  }, [activeRowId, rows]);

  useEffect(() => {
    setSelectedRows((current) => {
      if (current.size === 0) return current;
      const shown = new Set(rows.map((row) => row.id));
      const kept = [...current].filter((id) => shown.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [rows]);

  const copyNames = (names: readonly string[]) =>
    void writeClipboardText(names.join("\n")).catch(() =>
      errorToast.show("copy"),
    );

  const historyActionFor = (
    target: RepositoryRefTarget,
  ): RefAction | undefined => {
    const key = historyRefKey(target);
    const shown = selectedHistoryRefKeys.has(key);
    if (shown && !removableHistoryRefKeys.has(key)) return undefined;
    return {
      id: "toggleHistory",
      label: shown ? "Hide from graph" : "Show in graph",
      enabled: true,
      keys: shortcutKeys("toggleHistory"),
      run: () => onToggleHistoryRef(target),
    };
  };

  const refActionsFor = (row: RefActionRow) =>
    refs === undefined
      ? []
      : refActions(
          row,
          refs,
          { activeWorktreePath, writable: editing.writable, checkoutBlocked },
          {
            checkout: onSelectRef,
            toggleHistory: historyActionFor,
            compare: compare.actionFor,
            merge: merge.actionFor,
            rebase: rebase.actionFor,
            reset: reset.actionFor,
            showReflog: onShowReflog,
            pullRequests: (target) =>
              pullRequests.actionsFor(target, () => {
                setLinking(row.name);
                branchCard.open(branchCardTriggerId(row.id));
              }),
            pull: pull.allowed
              ? {
                  pulling: pull.pulling,
                  run: (branch) => void pull.pull(branch),
                }
              : undefined,
            push: push.canRun
              ? { pushing: push.running, run: (branch) => push.push(branch) }
              : undefined,
            pushTags: tagPush.handler,
            copyNames,
            settle,
            worktrees: {
              open: (start) => void newWorktree.open(start),
              ask: setAskedWorktree,
              remove: worktreeRemoval.remove,
              unlock: (worktree) => void worktreeRemoval.unlock(worktree),
            },
            editing,
          },
        );

  useListener(refIntents, (intent) => {
    if (intent._tag === "DraftRef") {
      editing.draft(intent.kind, commitStartPoint(intent.oid));
      return;
    }
    if (intent._tag === "Checkout") {
      onSelectRef(intent.target);
      return;
    }
    const { id, target } = intent;
    const branch =
      target._tag === "LocalBranch"
        ? refs?.branches.find(({ name }) => name === target.name)
        : undefined;
    const rowId = refRowId(
      branch?.settled === undefined || branch.name === currentBranch
        ? localBranchesSectionId
        : settledSectionId,
      target.name,
    );
    if (branch !== undefined && (id === "rename" || id === "setUpstream")) {
      setQuery("");
      reveal("branch", branch.name, rowId);
    }
    runAction(
      everyAction(
        refActionsFor({
          id: rowId,
          name: target.name,
          target,
          ...(branch?.upstream === undefined
            ? {}
            : { upstream: branch.upstream }),
        }),
      ).find((action) => action.id === id),
    );
  });

  const selectedRefs = useMemo(
    () =>
      selectedRows.size === 0
        ? []
        : rows.filter(
            (row): row is BranchesSidebarRefRow =>
              row.kind === "ref" && selectedRows.has(row.id),
          ),
    [rows, selectedRows],
  );
  const trunk = details.data?.trunk;
  const selectedGroupable = useMemo(
    () => groupableNames(selectedRefs, trunk),
    [selectedRefs, trunk],
  );
  const groupable = (row: BranchesSidebarRefRow) =>
    selectedRows.has(row.id) ? selectedGroupable : groupableNames([row], trunk);

  const actionsFor = (row: BranchesSidebarRefRow): readonly Action[] => {
    const selection = selectedRows.has(row.id) ? selectedRefs : [row];
    const actions: readonly Action[] =
      refs === undefined || selection.length < 2
        ? refActionsFor(row)
        : selectedRefActions(
            selection.map(({ target }) => target),
            refs,
            { activeWorktreePath, writable: editing.writable },
            { copyNames, editing, pushTags: tagPush.handler, settle },
          );
    if (row.details === undefined) return actions;
    const last = actions.findIndex(({ group }) => group === "delete");
    return actions.toSpliced(
      last < 0 ? actions.length : last,
      0,
      ...grouping.branchActions(groupable(row), row.id),
    );
  };

  const expandableActionsFor = (
    row: BranchesSidebarExpandableRow,
  ): readonly Action[] =>
    refs === undefined
      ? []
      : row.kind === "group"
        ? grouping.groupActions(row)
        : sectionActions(row, {
            activeWorktreePath,
            refs,
            writable: editing.writable,
            start: headStartPoint(head),
            fetching: pull.ready ? pull.fetching : undefined,
            fetch: (remote) => pull.fetch("HEAD", remote),
            refsIn: (folder) =>
              rowsMatching(filterQuery, "linear").flatMap((candidate) =>
                candidate.kind === "ref" &&
                candidate.sectionId === folder.sectionId &&
                candidate.name.startsWith(`${folder.path}/`)
                  ? [candidate.target]
                  : [],
              ),
            handlers: { copyNames, editing, pushTags: tagPush.handler, settle },
          });

  const rowActionsFor = (row: BranchesSidebarRow) =>
    row.kind === "ref"
      ? actionsFor(row)
      : row.kind === "stash"
        ? stashCommands.actionsFor(row.stash)
        : expandableActionsFor(row);

  useListener(savedStashes, (oid) => {
    if (query !== "") return;
    openRows.setSection(stashesSectionId, true);
    moveActive(stashRowId(oid));
  });

  const moveActive = (rowId: string | undefined) => {
    setSelectedRows(noSelectedRows);
    setChosenRowId(rowId);
  };

  const showTip = (
    row: BranchesSidebarRow | undefined,
    how: "opened" | "followed",
  ) => {
    if (row?.kind !== "ref" || refs === undefined) return;
    const tip = refSource(refs, row.target)?.commit;
    if (tip !== undefined) onShowTip(tip, how);
  };

  const setRowExpanded = (
    row: BranchesSidebarExpandableRow,
    expanded: boolean,
  ) => {
    if (row.kind === "section") openRows.setSection(row.sectionId, expanded);
    else openRows.setFolders([row.id], expanded);
  };

  const selectRow = (rowId: string, mode: RefSelectionMode) => {
    if (mode === "range") {
      if (selectedRows.size === 0) selectionAnchor.current = activeRowId;
    } else if (mode !== "keep") selectionAnchor.current = rowId;
    const next = selectRefRows(
      rows,
      selectedRows,
      mode === "range" ? selectionAnchor.current : chosenRowId,
      rowId,
      mode,
    );
    setSelectedRows(next);
    setChosenRowId(
      next.size === 0 || next.has(rowId) ? rowId : [...next].at(-1),
    );
  };

  const extendSelection = (step: 1 | -1) => {
    const next = nextRowOfKind(rows, activeRowId, step);
    if (next !== undefined) selectRow(next, "range");
  };

  const moveFocus = (step: 1 | -1) => {
    const active = rows.find((row) => row.id === activeRowId);
    if (selectedRows.size === 0 && active?.kind === "ref") {
      selectionAnchor.current = active.id;
      setSelectedRows(new Set([active.id]));
    }
    setChosenRowId(stepRow(rows, activeRowId, step));
  };

  const targetOf = (row: BranchesSidebarRow) =>
    selectedRows.size === 0 || selectedRows.has(row.id)
      ? row
      : (rows.find(({ id }) => selectedRows.has(id)) ?? row);

  const revealTarget = (row: BranchesSidebarRow) => {
    const { id } = targetOf(row);
    const together = selectedRows.has(id)
      ? rows.filter((other) => selectedRows.has(other.id))
      : [];
    if (
      sectionsRef.current?.revealAny([id, ...together.map(({ id }) => id)]) !==
      true
    )
      return false;
    setChosenRowId(id);
    return true;
  };

  const selectSection = () => {
    const active = rows.find((row) => row.id === activeRowId);
    const ids = sectionRefRowIds(
      rows,
      active?.sectionId ?? localBranchesSectionId,
    );
    const [first] = ids;
    if (first === undefined) return;
    const kept = active !== undefined && ids.includes(active.id);
    selectionAnchor.current = first;
    setSelectedRows(new Set(ids));
    if (!kept) setChosenRowId(first);
  };

  const activateRow = (row: BranchesSidebarRow) => {
    if (row.kind === "ref") {
      const checkout = actionsFor(row).find(({ id }) => id === "checkout");
      if (checkout?.reason === undefined) runAction(checkout);
      else errorToast.show("checkout", checkout.reason);
    } else if (row.kind === "stash") onOpenStash(row.stash.oid);
    else if (
      row.kind !== "section" ||
      !row.expanded ||
      sectionsRef.current?.showRows(row.id) !== true
    )
      setRowExpanded(row, !row.expanded);
  };

  const activateShown = (row: BranchesSidebarRow) => {
    const opens = row.kind === "ref" || row.kind === "stash";
    if (!opens || !revealTarget(row)) activateRow(row);
  };

  const firstClickedRow = useRef<string>(undefined);
  const holdDoubleClick = (event: MouseEvent<HTMLElement>) => {
    const rowId =
      event.target instanceof Element
        ? event.target.closest("[role=treeitem]")?.id
        : undefined;
    if (event.detail < 2) firstClickedRow.current = rowId;
    else if (rowId !== firstClickedRow.current) event.stopPropagation();
  };
  const openFirstClickedRow = () => {
    const row = rows.find(
      ({ id }) => rowElementId(id) === firstClickedRow.current,
    );
    if (row?.kind === "ref") activateRow(row);
  };

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isTreeKey(event)) return;
    if (event.target !== event.currentTarget)
      event.currentTarget.focus({ preventScroll: true });
    const activeRow = rows.find((row) => row.id === activeRowId);
    if (activeRow !== undefined && isContextMenuKey(event)) {
      event.preventDefault();
      if (revealTarget(activeRow)) return;
      const { id } = targetOf(activeRow);
      flushSync(() => setChosenRowId(id));
      openContextMenuAt(document.getElementById(rowElementId(id)));
      return;
    }
    if (event.key === "Escape" && selectedRows.size > 0) {
      event.preventDefault();
      setSelectedRows(noSelectedRows);
      return;
    }
    const handled = treeKeyAction(event, {
      activeRow,
      collapse: (row) => setRowExpanded(row, false),
      expand: (row) => setRowExpanded(row, true),
      copy: (row) =>
        runAction(
          rowActionsFor(targetOf(row)).find(({ id }) => id === "copyName"),
        ),
      extend: extendSelection,
      moveFocus,
      toggle: (row) => selectRow(row.id, "toggle"),
      hasQuery: query.length > 0,
      pageSize: Math.max(
        1,
        Math.floor(event.currentTarget.clientHeight / rowHeight) - 2,
      ),
      search: () => filterRef.current?.focus(),
      selectSection,
      rows,
      setActive: (rowId) => {
        moveActive(rowId);
        showTip(
          rows.find(({ id }) => id === rowId),
          "followed",
        );
      },
      activate: (row) =>
        activateShown(row.kind === "ref" ? targetOf(row) : row),
      clearQuery: () => setQuery(""),
    });
    if (handled) {
      event.preventDefault();
      return;
    }
    if (activeRow === undefined) return;
    const target = targetOf(activeRow);
    const actions = rowActionsFor(target);
    if (keyAction(actions, event) === undefined) return;
    event.preventDefault();
    if (!revealTarget(activeRow))
      runKeyAction(
        actions,
        event,
        document.getElementById(rowElementId(target.id)),
      );
  };

  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      treeRef.current?.focus();
      setChosenRowId(activeRowId ?? currentRefRowId(rows) ?? rows[0]?.id);
      return;
    }
    if (isPressed("Enter", event)) {
      if (event.repeat) return;
      const shown = query === filterQuery ? rows : rowsMatching(query);
      const rowId = chosenRowId ?? filterTarget(shown, query);
      const row = shown.find(({ id }) => id === rowId);
      if (row?.kind === "ref" || row?.kind === "stash") {
        event.preventDefault();
        if (row.id === activeRowId) activateShown(row);
        else activateRow(row);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (query.length > 0) setQuery("");
      else treeRef.current?.focus();
    }
  };

  const filterable =
    query !== "" ||
    refs === undefined ||
    refs.branches.length +
      refs.remoteBranches.length +
      refs.tags.length +
      stashes.length >
      1;
  const renderItem = (item: BranchesSidebarItem) => {
    if (grouping.edit !== undefined && grouping.edit.rowId === item.id)
      return <GroupNameField edit={grouping.edit} grouping={grouping} />;
    if (
      item.kind === "draft" ||
      (editedRowId !== undefined && editedRowId === item.id)
    )
      return (
        <RefEditField
          editing={editing}
          indent={item.kind === "row" ? rowIndent(item.row.level) : undefined}
          refs={refs}
        />
      );
    if (item.kind === "details") {
      const tag = refs?.tags.find(({ name }) => name === item.row.name);
      return tag === undefined ? null : (
        <TagDetails indent={rowIndent(item.row.level)} tag={tag} />
      );
    }
    if (item.kind === "detached") return <DetachedRow label={item.label} />;
    const row = item.row;
    if (row.kind === "stash")
      return (
        <StashRow
          actions={stashCommands.actionsFor(row.stash)}
          active={row.id === activeRowId}
          aside={selectedRows.size > 0 || !stashShown}
          elementId={rowElementId(row.id)}
          key={row.id}
          onActivate={() => setChosenRowId(row.id)}
          onOpen={() => onOpenStash(row.stash.oid)}
          position={row.position}
          setSize={row.setSize}
          stash={row.stash}
        />
      );
    if (row.kind === "group")
      return (
        <GroupRow
          actions={() => grouping.groupActions(row)}
          className={
            row.id === activeRowId
              ? selectedRows.size > 0
                ? asideRow
                : focusedRow
              : "hover:bg-sidebar-accent/50"
          }
          drop={grouping.dropOnGroup(row)}
          elementId={rowElementId(row.id)}
          key={row.id}
          onActivate={() => setChosenRowId(row.id)}
          onToggle={() => activateRow(row)}
          row={row}
        />
      );
    if (row.kind !== "ref")
      return (
        <SectionRow
          actions={() => expandableActionsFor(row)}
          active={row.id === activeRowId}
          aside={selectedRows.size > 0}
          key={row.id}
          onActivate={() => setChosenRowId(row.id)}
          onToggle={() => activateRow(row)}
          row={row}
        />
      );
    const refRow = (
      <RefRow
        actions={() => actionsFor(row)}
        active={row.id === activeRowId}
        aside={selectedRows.size > 0 && !selectedRows.has(row.id)}
        card={row.target._tag === "LocalBranch" ? branchCard : undefined}
        changes={changesIn(row.checkout?.path)}
        key={row.id}
        onActivate={(mode) => {
          selectRow(row.id, mode);
          if (mode === "replace") showTip(row, "opened");
          merge.inspect(row.target);
          rebase.inspect(row.target);
        }}
        onToggleHistory={() => onToggleHistoryRef(row.target)}
        pullRequests={
          row.target._tag === "LocalBranch"
            ? pullRequests.forBranch(row.name)
            : noPullRequests
        }
        removableFromHistory={removableHistoryRefKeys.has(
          historyRefKey(row.target),
        )}
        row={row}
        selected={selectedRows.has(row.id) || deleting(row.target)}
        several={selectedRows.size > 1 || deleting(row.target)}
        selectedInHistory={selectedHistoryRefKeys.has(
          historyRefKey(row.target),
        )}
      />
    );
    return row.details === undefined ? (
      refRow
    ) : (
      <DetailedRowFrame
        details={row.details}
        name={row.name}
        drop={grouping.dropOnBranch(row.id, row.details, groupable(row))}
        key={row.id}
      >
        {refRow}
      </DetailedRowFrame>
    );
  };

  return (
    <nav
      aria-label="Branches"
      className="group/branches @container flex h-full min-h-0 flex-col overflow-hidden bg-sidebar text-sidebar-foreground"
      onClickCapture={holdDoubleClick}
      onDoubleClick={openFirstClickedRow}
    >
      <h2 className="sr-only">Branches</h2>
      <div
        className={cn(
          "h-2 shrink-0",
          (filterable || details.offered) &&
            "flex h-11 items-center justify-end gap-1 px-2",
        )}
      >
        {filterable ? (
          <>
            <BranchesSidebarFilter
              inputRef={filterRef}
              onKeyDown={handleFilterKeyDown}
              onQueryChange={(text) => {
                setQuery(text);
                moveActive(undefined);
              }}
              query={query}
              targetRowId={targetRowId}
            />
            <ScrollTopButton region={treeRef} />
          </>
        ) : null}
        {details.offered ? (
          <BranchesViewMenu onChange={setView} view={view} />
        ) : filterable ? (
          <IconToggles
            toggles={[
              {
                label: "Tree view",
                Icon: IconListTree,
                pressed: view === "tree",
                onChange: (tree) => setView(tree ? "tree" : "linear"),
              },
            ]}
          />
        ) : null}
      </div>
      <DockedTree
        activeRowId={activeRowId}
        busy={activation.checkingOut !== undefined}
        editedRowId={editedRowId}
        items={items}
        onKeyDown={handleTreeKeyDown}
        renderItem={renderItem}
        sections={sectionsRef}
        treeRef={treeRef}
      >
        <SidebarStatus
          query={query}
          repositoryRefs={repositoryRefs}
          rows={rows}
        />
      </DockedTree>
      <BranchCard
        handle={branchCard}
        history={history}
        linking={linking}
        onLinkingEnd={() => {
          setLinking(undefined);
          focusTree();
        }}
        pullRequests={pullRequests}
      />
      <RefEditingStatus editing={editing} onOpenCommit={onOpenCommit} />
      <TagPushConfirmation push={tagPush} />
      <WorktreeRemovalConfirmation removal={worktreeRemoval} />
      {newBranch === undefined || refs === undefined ? null : (
        <NewBranchDialog
          canSwitch={
            checkoutBlocked === undefined ||
            activeWorktreePath !== mainWorktreePath(refs)
          }
          refs={refs}
          startPoint={newBranch.startPoint}
          onCancel={refEditing.cancel}
          onCreate={refEditing.createBranch}
        />
      )}
      {askedWorktree === undefined ? null : (
        <NewWorktreeDialog
          start={askedWorktree}
          onCancel={closeWorktreeDialog}
          onCreate={(follow) => {
            closeWorktreeDialog();
            void newWorktree.open(askedWorktree, follow);
          }}
        />
      )}
    </nav>
  );
}

function groupableNames(
  refs: readonly BranchesSidebarRefRow[],
  trunk: string | undefined,
) {
  return refs.flatMap(({ details, name }) =>
    details === undefined || name === trunk ? [] : name,
  );
}

function rowNearest(
  before:
    | {
        readonly rows: readonly BranchesSidebarRow[];
        readonly index: number;
      }
    | undefined,
  rows: readonly BranchesSidebarRow[],
) {
  const parent = (row: BranchesSidebarRow | undefined) =>
    row === undefined || row.kind === "section" ? undefined : row.parentId;
  const { rows: earlier = [], index = 0 } = before ?? {};
  const shown = new Set(rows.map(({ id }) => id));
  const folder = parent(earlier[index]);
  return (
    [
      ...earlier.slice(index + 1).filter((row) => parent(row) === folder),
      ...earlier.slice(0, index).toReversed(),
    ].find(({ id }) => shown.has(id)) ?? rows[0]
  )?.id;
}
