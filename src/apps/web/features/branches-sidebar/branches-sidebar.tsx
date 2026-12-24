import {
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BranchSettlingApi } from "#contracts/branch-settling/branch-settling.contract.ts";
import type { PullRequest } from "#contracts/pull-requests/pull-requests.contract.ts";
import type { RepositoryRefTarget } from "#contracts/repository-refs/repository-refs.contract.ts";
import {
  everyAction,
  keyAction,
  runAction,
} from "#web/components/ui/action-menu.tsx";
import {
  isContextMenuKey,
  openContextMenuAt,
} from "#web/components/ui/context-menu.tsx";
import { IconSwitch } from "#web/components/ui/icon-switch.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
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
  RefRow,
  rowElementId,
  SectionRow,
} from "#web/features/branches-sidebar/branches-sidebar-rows.tsx";
import {
  type BranchesSidebarExpandableRow,
  type BranchesSidebarItem,
  type BranchesSidebarRefRow,
  type BranchesSidebarRow,
  type BranchesSidebarScope,
  branchesSidebarItems,
  buildBranchesSidebarRows,
  currentRefRowId,
  filterTargetRowId,
  localBranchesSectionId,
  refFolderIds,
  refRowId,
  refSectionId,
  rowHeight,
  scopeShowing,
  settledSectionId,
  stashesSectionId,
  stashRowId,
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
  branchViewOptions,
  useBranchesSidebarView,
  useOpenRows,
} from "#web/features/branches-sidebar/sidebar-view-controls.tsx";
import { writeClipboardText } from "#web/features/clipboard/write-clipboard-text.ts";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";
import type { CompareActions } from "#web/features/comparison/comparison.ts";
import type { MergeActions } from "#web/features/merge/merge-actions.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import {
  useCurrentBranch,
  useOperationInProgress,
} from "#web/features/operation-recovery/use-operation.ts";
import type { PullRequests } from "#web/features/pull-requests/pull-requests.tsx";
import type { RebaseActions } from "#web/features/rebase/rebase-actions.ts";
import {
  type RefAction,
  type RefActionRow,
  refActions,
  selectedRefActions,
} from "#web/features/refs/ref-actions.ts";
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
  headStartPoint,
  useRefActivation,
  useScopedRepositoryRefs,
} from "#web/features/refs/repository-refs.ts";
import { TagDetails } from "#web/features/refs/tag-details.tsx";
import {
  TagPushConfirmation,
  useTagPush,
} from "#web/features/refs/tag-push.tsx";
import { usePull } from "#web/features/remote-sync/use-pull.ts";
import type { RepositoryHistory } from "#web/features/repository-history/repository-history.ts";
import type { ResetActions } from "#web/features/reset/reset-actions.tsx";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";
import {
  StashDropConfirmation,
  StashRow,
} from "#web/features/stashes/stash-sidebar.tsx";
import {
  savedStashes,
  useStashCommands,
  useStashes,
} from "#web/features/stashes/stashes.ts";
import { useRefocus } from "#web/lib/focus.ts";
import { useListener } from "#web/lib/listener-bus.ts";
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
  readonly removableHistoryRefKeys: ReadonlySet<string>;
  readonly selectedHistoryRefKeys: ReadonlySet<string>;
}): JSX.Element {
  const activeWorktreePath = useRepositoryScope()?.worktreePath ?? "";
  const repositoryRefs = useScopedRepositoryRefs();
  const activation = useRefActivation(repositoryRefs);
  const checkoutBlocked = useOperationInProgress();
  const pull = usePull();
  const tagPush = useTagPush();
  const stashes = useStashes();
  const currentBranch = useCurrentBranch().name;
  const stashCommands = useStashCommands();
  const settling = useCommand(BranchSettlingApi.settle);
  const errorToast = useErrorToast();
  const settle = (names: readonly string[], settled: boolean) =>
    void settling
      .run({ names, settled })
      .then((result) => errorToast.failure("settleBranches", result));
  const [selectedRows, setSelectedRows] = useState(noSelectedRows);
  const [query, setQuery] = useState("");
  const filterQuery = useDeferredValue(query);
  const [scope, setScope] = useState<BranchesSidebarScope>("all");
  const openRows = useOpenRows();
  const { sections: expandedSections, folders: expandedFolders } = openRows;
  const [view, setView] = useBranchesSidebarView();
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
            scope,
            { view: as, folders: expandedFolders },
            stashes,
            currentBranch,
          ),
    [
      activeWorktreePath,
      currentBranch,
      expandedSections,
      expandedFolders,
      refs,
      scope,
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
  useRefocus(stashCommands.dropping.stash, focusTree);
  const reveal = (kind: RefKind, name: string, settled?: boolean) => {
    const sectionId = settled ? settledSectionId : refSectionId(kind);
    openRows.setSection(sectionId, true);
    openRows.setFolders(refFolderIds(sectionId, name), true);
    setChosenRowId(refRowId(sectionId, name));
    treeRef.current?.focus();
  };
  const refEditing = useRefEditing({
    refs,
    focusTree,
    reveal,
    onCreated: (name) => {
      if (checkoutBlocked === undefined)
        onSelectRef({ _tag: "LocalBranch", name });
    },
    onRenamed: onBranchRenamed,
  });
  const editing = {
    ...refEditing,
    draft: (kind: RefKind, startPoint: StartPoint) => {
      const sectionId = refSectionId(kind);
      setScope((current) => scopeShowing(current, sectionId));
      openRows.setSection(sectionId, true);
      refEditing.draft(kind, startPoint);
    },
  };
  const edit = editing.edit;
  const editedRowId =
    edit === undefined || edit.kind === "create" ? undefined : edit.rowId;
  const draftSectionId =
    edit?.kind === "create" ? refSectionId(edit.ref) : undefined;
  const detailsRowId = rows.find(
    (row) =>
      row.id === chosenRowId && row.kind === "ref" && row.target._tag === "Tag",
  )?.id;
  const items = useMemo(
    () => branchesSidebarItems(rows, draftSectionId, detailsRowId),
    [rows, draftSectionId, detailsRowId],
  );
  const activeIndexRef = useRef(-1);
  useEffect(() => {
    const index = rows.findIndex((row) => row.id === activeRowId);
    if (index >= 0) activeIndexRef.current = index;
    else if (activeRowId !== undefined) {
      setChosenRowId(
        rows[Math.min(activeIndexRef.current, rows.length - 1)]?.id,
      );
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
      label: shown ? "Remove from history" : "Add to history",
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
            pushTags: tagPush.handler,
            copyNames,
            settle,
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
    if (branch !== undefined && (id === "rename" || id === "setUpstream")) {
      setQuery("");
      setScope((current) => scopeShowing(current, localBranchesSectionId));
      reveal("branch", branch.name, branch.settled !== undefined);
    }
    runAction(
      everyAction(
        refActionsFor({
          id: refRowId(
            branch?.settled === undefined
              ? localBranchesSectionId
              : settledSectionId,
            target.name,
          ),
          name: target.name,
          target,
          ...(branch?.upstream === undefined
            ? {}
            : { upstream: branch.upstream }),
        }),
      ).find((action) => action.id === id),
    );
  });

  const actionsFor = (row: BranchesSidebarRefRow) => {
    if (
      refs === undefined ||
      selectedRows.size < 2 ||
      !selectedRows.has(row.id)
    )
      return refActionsFor(row);
    const selection = rows.filter(
      (candidate): candidate is BranchesSidebarRefRow =>
        candidate.kind === "ref" && selectedRows.has(candidate.id),
    );
    if (selection.length < 2) return refActionsFor(row);
    return selectedRefActions(
      selection.map(({ target }) => target),
      refs,
      { writable: editing.writable },
      { copyNames, editing, pushTags: tagPush.handler, settle },
    );
  };

  const expandableActionsFor = (row: BranchesSidebarExpandableRow) =>
    refs === undefined
      ? []
      : sectionActions(row, {
          refs,
          writable: editing.writable,
          start: headStartPoint(activeHead(refs, activeWorktreePath)),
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
    setScope((current) => scopeShowing(current, stashesSectionId));
    openRows.setSection(stashesSectionId, true);
    moveActive(stashRowId(oid));
  });

  const moveActive = (rowId: string | undefined) => {
    setSelectedRows(noSelectedRows);
    setChosenRowId(rowId);
  };

  const setRowExpanded = (
    row: BranchesSidebarExpandableRow,
    expanded: boolean,
  ) => {
    if (row.kind === "folder") openRows.setFolders([row.id], expanded);
    else openRows.setSection(row.sectionId, expanded);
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
      row.kind === "folder" ||
      !row.expanded ||
      sectionsRef.current?.showRows(row.id) !== true
    )
      setRowExpanded(row, !row.expanded);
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
    const activeRow = rows.find((row) => row.id === activeRowId);
    if (activeRow !== undefined && isContextMenuKey(event)) {
      event.preventDefault();
      openContextMenuAt(document.getElementById(rowElementId(activeRow.id)));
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
        runAction(actionsFor(row).find(({ id }) => id === "copyName")),
      extend: extendSelection,
      hasQuery: query.length > 0,
      pageSize: Math.max(
        1,
        Math.floor(event.currentTarget.clientHeight / rowHeight) - 2,
      ),
      search: () => filterRef.current?.focus(),
      selectSection,
      rows,
      setActive: moveActive,
      toggleHistoryRef: (row) => onToggleHistoryRef(row.target),
      activate: activateRow,
      clearQuery: () => setQuery(""),
    });
    if (handled) {
      event.preventDefault();
      return;
    }
    if (
      activeRow !== undefined &&
      runAction(keyAction(rowActionsFor(activeRow), event))
    )
      event.preventDefault();
  };

  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      treeRef.current?.focus();
      setChosenRowId(activeRowId ?? currentRefRowId(rows) ?? rows[0]?.id);
      return;
    }
    if (event.key === "Enter") {
      const shown = query === filterQuery ? rows : rowsMatching(query);
      const rowId = chosenRowId ?? filterTarget(shown, query);
      const row = shown.find(({ id }) => id === rowId);
      if (row?.kind === "ref") {
        event.preventDefault();
        activateRow(row);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (query.length > 0) setQuery("");
      else treeRef.current?.focus();
    }
  };

  const renderItem = (item: BranchesSidebarItem) => {
    if (
      item.kind === "draft" ||
      (editedRowId !== undefined && editedRowId === item.id)
    )
      return (
        <RefEditField
          editing={editing}
          level={item.kind === "row" ? item.row.level : 2}
          refs={refs}
        />
      );
    if (item.kind === "details") {
      const tag = refs?.tags.find(({ name }) => name === item.row.name);
      return tag === undefined ? null : (
        <TagDetails level={item.row.level} tag={tag} />
      );
    }
    if (item.kind !== "row") return null;
    const row = item.row;
    if (row.kind === "stash")
      return (
        <StashRow
          actions={stashCommands.actionsFor(row.stash)}
          active={row.id === activeRowId}
          elementId={rowElementId(row.id)}
          key={row.id}
          onActivate={() => setChosenRowId(row.id)}
          onOpen={() => onOpenStash(row.stash.oid)}
          position={row.position}
          setSize={row.setSize}
          stash={row.stash}
        />
      );
    if (row.kind !== "ref")
      return (
        <SectionRow
          actions={() => expandableActionsFor(row)}
          active={row.id === activeRowId}
          key={row.id}
          onActivate={() => setChosenRowId(row.id)}
          onToggle={() => activateRow(row)}
          row={row}
        />
      );
    return (
      <RefRow
        actions={() => actionsFor(row)}
        active={row.id === activeRowId}
        card={row.target._tag === "LocalBranch" ? branchCard : undefined}
        key={row.id}
        onActivate={(mode) => {
          selectRow(row.id, mode);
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
        selected={selectedRows.has(row.id)}
        selectedInHistory={selectedHistoryRefKeys.has(
          historyRefKey(row.target),
        )}
      />
    );
  };

  return (
    <nav
      aria-label="Branches"
      className="@container flex h-full min-h-0 flex-col overflow-hidden border-sidebar-border/50 border-r bg-sidebar text-sidebar-foreground"
      onClickCapture={holdDoubleClick}
      onDoubleClick={openFirstClickedRow}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-3 py-2 @min-[19rem]:h-12 @min-[19rem]:flex-nowrap">
        <h2 className="sr-only">Branches</h2>
        <BranchesSidebarFilter
          inputRef={filterRef}
          onKeyDown={handleFilterKeyDown}
          onQueryChange={(text) => {
            setQuery(text);
            moveActive(undefined);
          }}
          onScopeChange={setScope}
          query={query}
          scope={scope}
          targetRowId={targetRowId}
        />
        <ScrollTopButton className="[&.invisible]:hidden" region={treeRef} />
        <IconSwitch
          label="Branch view"
          options={branchViewOptions}
          value={view}
          onChange={setView}
        />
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
          scope={scope}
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
      <StashDropConfirmation commands={stashCommands} />
    </nav>
  );
}
