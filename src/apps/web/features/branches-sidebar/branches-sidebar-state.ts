import type { SettledDay } from "#contracts/branch-settling/branch-settling.contract.ts";
import type {
  BranchUpstream,
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RepositoryStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { branchChoices } from "#web/features/branch-picker/branch-picker.tsx";
import {
  type BranchesSidebarFolderRow,
  buildBranchTree,
  type RowHierarchy,
} from "#web/features/branches-sidebar/branch-tree.ts";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";
import type { RefKind } from "#web/features/refs/ref-kinds.ts";
import { activeHead } from "#web/features/refs/repository-refs.ts";

export const localBranchesSectionId = "branches";
export const settledSectionId = "settled";
export const tagsSectionId = "tags";
export const stashesSectionId = "stashes";

export type BranchesSidebarScope =
  | "all"
  | "local"
  | "remote"
  | "tags"
  | "stashes";
export type BranchesSidebarSectionScope =
  | Exclude<BranchesSidebarScope, "all">
  | "settled";
export type BranchesSidebarView = "linear" | "tree";

export interface BranchesSidebarTreeOptions {
  readonly view: BranchesSidebarView;
  readonly folders: ReadonlyMap<string, boolean>;
}

export interface BranchesSidebarSectionRow extends RowHierarchy {
  readonly count: number;
  readonly expanded: boolean;
  readonly id: string;
  readonly kind: "section";
  readonly scope: BranchesSidebarSectionScope;
  readonly sectionId: string;
  readonly title: string;
  readonly truncated: boolean;
}

export interface BranchesSidebarRefRow extends RowHierarchy {
  readonly current: boolean;
  readonly id: string;
  readonly kind: "ref";
  readonly name: string;
  readonly label: string;
  readonly parentId: string;
  readonly sectionId: string;
  readonly target: RepositoryRefTarget;
  readonly upstream?: BranchUpstream;
  readonly tip?: string;
  readonly settled?: SettledDay;
  readonly checkout?: {
    readonly kind: "repository" | "worktree";
    readonly path: string;
  };
}

export interface BranchesSidebarStashRow extends RowHierarchy {
  readonly id: string;
  readonly kind: "stash";
  readonly parentId: string;
  readonly sectionId: string;
  readonly stash: RepositoryStash;
}

export interface BranchesSidebarStashes {
  readonly list: readonly RepositoryStash[];
  readonly drafting: boolean;
}

export type BranchesSidebarRow =
  | BranchesSidebarRefRow
  | BranchesSidebarFolderRow
  | BranchesSidebarSectionRow
  | BranchesSidebarStashRow;

export type BranchesSidebarExpandableRow = Exclude<
  BranchesSidebarRow,
  { kind: "ref" | "stash" }
>;

export type BranchesSidebarItem =
  | {
      readonly id: string;
      readonly kind: "row";
      readonly row: BranchesSidebarRow;
    }
  | { readonly id: "ref-draft"; readonly kind: "draft" }
  | { readonly id: "stash-draft"; readonly kind: "stash-draft" }
  | {
      readonly id: "tag-details";
      readonly kind: "details";
      readonly row: BranchesSidebarRefRow;
    };

export type RefSelectionMode = "replace" | "toggle" | "range" | "keep";

const kindSections: Record<RefKind, string> = {
  branch: localBranchesSectionId,
  tag: tagsSectionId,
};

export const defaultExpandedSections: ReadonlySet<string> = new Set([
  localBranchesSectionId,
]);

export function remoteSectionId(remote: string): string {
  return `remote:${remote}`;
}

export function buildBranchesSidebarRows(
  refs: RepositoryRefs,
  activeWorktreePath: string,
  expandedSections: ReadonlySet<string>,
  query: string,
  scope: BranchesSidebarScope,
  tree: BranchesSidebarTreeOptions,
  stashes: BranchesSidebarStashes,
): readonly BranchesSidebarRow[] {
  const matches = createMatcher(query);
  const searching = query.trim().length > 0;
  const filtering = searching || scope !== "all";
  const currentBranch = activeHead(refs, activeWorktreePath)?.branch;
  const mainPath = refs.worktrees.find((worktree) => worktree.main)?.path;
  const listed = <Source>(
    source: readonly Source[],
    build: (source: readonly Source[]) => readonly RefDraft[],
  ): Pick<SectionDraft, "size" | "refs"> => {
    if (!searching) return { size: source.length, refs: () => build(source) };
    const built = build(source);
    return { size: built.length, refs: () => built };
  };
  const localRefs = (branches: readonly LocalBranch[]): readonly RefDraft[] =>
    branches
      .toSorted(
        (left, right) =>
          branchPriority(left.name, left.worktreePath, currentBranch) -
          branchPriority(right.name, right.worktreePath, currentBranch),
      )
      .filter((branch) => matches(branch.name))
      .map((branch) => ({
        current: branch.name === currentBranch,
        name: branch.name,
        target: { _tag: "LocalBranch", name: branch.name },
        ...(branch.upstream === undefined ? {} : { upstream: branch.upstream }),
        ...(branch.target === undefined ? {} : { tip: branch.target }),
        ...(branch.settled === undefined ? {} : { settled: branch.settled }),
        ...(branch.worktreePath === undefined
          ? {}
          : {
              checkout: {
                kind:
                  branch.worktreePath === mainPath
                    ? ("repository" as const)
                    : ("worktree" as const),
                path: branch.worktreePath,
              },
            }),
      }));
  const listedStashes = searching
    ? stashes.list.filter((stash) => matches(stash.name))
    : stashes.list;
  const sections: readonly SectionDraft[] = [
    {
      ...listed(
        refs.branches.filter((branch) => branch.settled === undefined),
        localRefs,
      ),
      sectionId: localBranchesSectionId,
      scope: "local",
      title: "Local",
      truncated: refs.truncated.branches,
    },
    {
      ...listed(
        refs.branches.filter((branch) => branch.settled !== undefined),
        localRefs,
      ),
      sectionId: settledSectionId,
      scope: "settled",
      title: "Settled",
      truncated: false,
    },
    ...groupByRemote(refs.remoteBranches).map(([remote, branches]) => ({
      ...listed(branches, (source) =>
        source
          .filter((branch) => matches(branch.name))
          .map((branch) => ({
            current: false,
            name: branch.name,
            target: {
              _tag: "RemoteBranch",
              name: branch.name,
              remote,
            } as const,
          })),
      ),
      sectionId: remoteSectionId(remote),
      scope: "remote" as const,
      title: remote,
      truncated: refs.truncated.remoteBranches,
    })),
    {
      ...listed(refs.tags, (source) =>
        source
          .filter((tag) => matches(tag.name))
          .map((tag) => ({
            current: false,
            name: tag.name,
            target: { _tag: "Tag", name: tag.name } as const,
          })),
      ),
      sectionId: tagsSectionId,
      scope: "tags",
      title: "Tags",
      truncated: refs.truncated.tags,
    },
    {
      size: listedStashes.length,
      stashes: listedStashes,
      refs: () => [],
      sectionId: stashesSectionId,
      scope: "stashes",
      title: "Stashes",
      truncated: false,
    },
  ];

  const visibleSections = sections
    .filter(sectionMatchesScope(scope))
    .filter(
      (section) =>
        (section.scope === "stashes" && stashes.drafting) ||
        ((!filtering || section.size > 0) &&
          ((section.scope !== "tags" && section.scope !== "settled") ||
            section.size > 0 ||
            section.truncated) &&
          (section.scope !== "stashes" || section.size > 0)),
    );
  return visibleSections.flatMap((section, index): BranchesSidebarRow[] => {
    const expanded =
      searching ||
      section.scope === scope ||
      expandedSections.has(section.sectionId) ||
      (section.scope === "stashes" && stashes.drafting);
    const header: BranchesSidebarSectionRow = {
      level: 1,
      position: index + 1,
      setSize: visibleSections.length,
      count: section.size,
      expanded,
      id: `section:${section.sectionId}`,
      kind: "section",
      scope: section.scope,
      sectionId: section.sectionId,
      title: section.title,
      truncated: section.truncated,
    };
    if (!expanded) return [header];
    if (section.stashes !== undefined)
      return [
        header,
        ...section.stashes.map(
          (stash, position): BranchesSidebarStashRow => ({
            id: `stash:${stash.oid}`,
            kind: "stash",
            level: 2,
            parentId: header.id,
            position: position + 1,
            sectionId: section.sectionId,
            setSize: section.stashes?.length ?? 0,
            stash,
          }),
        ),
      ];
    const sectionRefs = section.refs();
    const refRows = sectionRefs.map(
      (ref, position): BranchesSidebarRefRow => ({
        ...ref,
        id: refRowId(section.sectionId, ref.name),
        kind: "ref",
        sectionId: section.sectionId,
        label: ref.name,
        level: 2,
        parentId: header.id,
        position: position + 1,
        setSize: sectionRefs.length,
      }),
    );
    return [
      header,
      ...(tree.view === "tree"
        ? buildBranchTree(refRows, tree.folders, searching)
        : refRows),
    ];
  });
}

export function refSectionId(kind: RefKind) {
  return kindSections[kind];
}

export function branchesSidebarItems(
  rows: readonly BranchesSidebarRow[],
  draftSectionId: string | undefined,
  detailsRowId: string | undefined,
  stashDraft: boolean,
): readonly BranchesSidebarItem[] {
  const items: BranchesSidebarItem[] = rows.flatMap(
    (row): BranchesSidebarItem[] =>
      row.id === detailsRowId && row.kind === "ref"
        ? [
            { id: row.id, kind: "row", row },
            { id: "tag-details", kind: "details", row },
          ]
        : [{ id: row.id, kind: "row", row }],
  );
  if (draftSectionId !== undefined)
    items.splice(draftPosition(rows, draftSectionId), 0, {
      id: "ref-draft",
      kind: "draft",
    });
  if (stashDraft) {
    const header = items.findIndex(
      (item) => item.id === `section:${stashesSectionId}`,
    );
    items.splice(header < 0 ? items.length : header + 1, 0, {
      id: "stash-draft",
      kind: "stash-draft",
    });
  }
  return items;
}

export type BranchesSidebarSectionItem = {
  readonly id: string;
  readonly kind: "row";
  readonly row: BranchesSidebarSectionRow;
};

export function isSectionItem(
  item: BranchesSidebarItem | undefined,
): item is BranchesSidebarSectionItem {
  return item?.kind === "row" && item.row.kind === "section";
}

export function firstDockedIndex(items: readonly BranchesSidebarItem[]) {
  return items.findIndex(
    (item) =>
      isSectionItem(item) && item.row.sectionId !== localBranchesSectionId,
  );
}

export function estimateItemHeight(item: BranchesSidebarItem | undefined) {
  if (item?.kind === "draft") return 40;
  if (item?.kind === "stash-draft") return 52;
  if (item?.kind === "details") return 56;
  return 32;
}

export function selectRefRows(
  rows: readonly BranchesSidebarRow[],
  selected: ReadonlySet<string>,
  anchorId: string | undefined,
  rowId: string,
  mode: RefSelectionMode,
): ReadonlySet<string> {
  const kinds = new Map(
    rows.flatMap((row) => {
      const kind = selectableKind(row);
      return kind === undefined ? [] : [[row.id, kind] as const];
    }),
  );
  const kind = kinds.get(rowId);
  const sameKind = (id: string | undefined): id is string =>
    id !== undefined && kinds.get(id) === kind;
  if (kind === undefined || mode === "replace") return new Set();
  if (mode === "keep") return selected.has(rowId) ? selected : new Set();
  if (mode === "toggle") {
    const kept = [...selected].filter(sameKind);
    const next = new Set(
      kept.length === 0 && sameKind(anchorId) ? [anchorId] : kept,
    );
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    return next;
  }
  const from = rows.findIndex((row) => row.id === anchorId);
  const to = rows.findIndex((row) => row.id === rowId);
  if (from < 0 || !sameKind(anchorId)) return new Set([rowId]);
  return new Set(
    rows
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .filter((row) => selectableKind(row) === kind)
      .map((row) => row.id),
  );
}

function selectableKind(row: BranchesSidebarRow) {
  if (row.kind !== "ref" || row.target._tag === "RemoteBranch")
    return undefined;
  return row.target._tag;
}

export function refRowId(sectionId: string, name: string) {
  return `ref:${sectionId}:${name}`;
}

export function refFolderIds(
  sectionId: string,
  name: string,
): readonly string[] {
  const parts = name.split("/").slice(0, -1);
  return parts.map(
    (_, index) => `folder:${sectionId}:${parts.slice(0, index + 1).join("/")}`,
  );
}

export function scopeShowing(
  scope: BranchesSidebarScope,
  sectionId: string,
): BranchesSidebarScope {
  const sectionScope =
    sectionId === localBranchesSectionId || sectionId === settledSectionId
      ? "local"
      : sectionId === tagsSectionId
        ? "tags"
        : sectionId === stashesSectionId
          ? "stashes"
          : "remote";
  return scope === "all" || scope === sectionScope ? scope : sectionScope;
}

function sectionMatchesScope(scope: BranchesSidebarScope) {
  return (section: SectionDraft) =>
    scope === "all" ||
    section.scope === scope ||
    (scope === "local" && section.scope === "settled");
}

export function toggleSection(
  expandedSections: ReadonlySet<string>,
  sectionId: string,
): ReadonlySet<string> {
  const next = new Set(expandedSections);
  if (next.has(sectionId)) next.delete(sectionId);
  else next.add(sectionId);
  return next;
}

export function stepRow(
  rows: readonly BranchesSidebarRow[],
  activeRowId: string | undefined,
  step: number,
): string | undefined {
  if (rows.length === 0) return undefined;
  const activeIndex = rows.findIndex((row) => row.id === activeRowId);
  const nextIndex =
    activeIndex < 0
      ? step > 0
        ? 0
        : rows.length - 1
      : Math.min(rows.length - 1, Math.max(0, activeIndex + step));
  return rows[nextIndex]?.id;
}

export function currentRefRowId(
  rows: readonly BranchesSidebarRow[],
): string | undefined {
  return rows.find((row) => row.kind === "ref" && row.current)?.id;
}

export function filterTargetRowId(
  rows: readonly BranchesSidebarRow[],
  refs: RepositoryRefs,
  activeWorktreePath: string,
  query: string,
): string | undefined {
  const name = query.trim();
  if (name === "") return undefined;
  const matches = rows.filter((row) => row.kind === "ref");
  const exact = matches.find((row) => row.name === name);
  if (exact !== undefined) return exact.id;
  const rowIds = new Map(
    matches.map((row) => [historyRefKey(row.target), row.id]),
  );
  const active = activeHead(refs, activeWorktreePath)?.branch;
  const choice = branchChoices(refs, activeWorktreePath, active).find(
    ({ target }) => rowIds.has(historyRefKey(target)),
  );
  return choice === undefined
    ? matches[0]?.id
    : rowIds.get(historyRefKey(choice.target));
}

function draftPosition(rows: readonly BranchesSidebarRow[], sectionId: string) {
  const index = rows.findIndex(
    (row) => row.kind === "section" && row.sectionId === sectionId,
  );
  if (index >= 0) return index + 1;
  return sectionId === localBranchesSectionId ? 0 : rows.length;
}

function createMatcher(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return (name: string) =>
    normalized.length === 0 || name.toLocaleLowerCase().includes(normalized);
}

function branchPriority(
  name: string,
  worktreePath: string | undefined,
  currentBranch: string | undefined,
): number {
  if (name === currentBranch) return 0;
  if (worktreePath !== undefined) return 1;
  return 2;
}

function groupByRemote(
  remoteBranches: readonly RemoteBranch[],
): readonly (readonly [string, readonly RemoteBranch[]])[] {
  const groups = new Map<string, RemoteBranch[]>();
  for (const branch of remoteBranches) {
    const group = groups.get(branch.remote);
    if (group === undefined) groups.set(branch.remote, [branch]);
    else group.push(branch);
  }
  return [...groups.entries()];
}

type RefDraft = Omit<
  BranchesSidebarRefRow,
  | "id"
  | "kind"
  | "sectionId"
  | "label"
  | "level"
  | "parentId"
  | "position"
  | "setSize"
>;

interface SectionDraft {
  readonly size: number;
  readonly refs: () => readonly RefDraft[];
  readonly stashes?: readonly RepositoryStash[];
  readonly sectionId: string;
  readonly scope: BranchesSidebarSectionScope;
  readonly title: string;
  readonly truncated: boolean;
}
