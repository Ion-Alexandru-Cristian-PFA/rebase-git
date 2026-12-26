import type { SettledDay } from "#contracts/branch-settling/branch-settling.contract.ts";
import type {
  BranchUpstream,
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RepositoryStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import {
  ancestorsOf,
  type BranchesSidebarGroupRow,
  buildFamilyRows,
  type FamilyOptions,
  type FamilyPlace,
  familyRowHeight,
  groupRowHeight,
  parentsOf,
} from "#web/features/branch-families/family-tree.ts";
import {
  branchChoices,
  refMatcher,
  searchBranches,
} from "#web/features/branch-picker/branch-choices.tsx";
import {
  type BranchesSidebarFolderRow,
  buildBranchTree,
  type RowHierarchy,
} from "#web/features/branches-sidebar/branch-tree.ts";
import { historyRefKey } from "#web/features/commit-graph/scope/history-scope.ts";
import type { RefKind } from "#web/features/refs/ref-kinds.ts";
import {
  activeHead,
  refTargetName,
} from "#web/features/refs/repository-refs.ts";

export const localBranchesSectionId = "branches";
export const settledSectionId = "settled";
export const tagsSectionId = "tags";
export const stashesSectionId = "stashes";

export type BranchesSidebarSectionScope =
  | "local"
  | "settled"
  | "remote"
  | "tags"
  | "stashes";
export const branchesSidebarViews = ["linear", "tree", "families"] as const;
export type BranchesSidebarView = (typeof branchesSidebarViews)[number];

export interface BranchesSidebarTreeOptions {
  readonly view: BranchesSidebarView;
  readonly folders: ReadonlyMap<string, boolean>;
  readonly families?: FamilyOptions | undefined;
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
  readonly unpushed?: boolean;
  readonly tip?: string;
  readonly settled?: SettledDay;
  readonly checkout?: {
    readonly kind: "repository" | "worktree";
    readonly path: string;
  };
  readonly family?: FamilyPlace;
}

export interface BranchesSidebarStashRow extends RowHierarchy {
  readonly id: string;
  readonly kind: "stash";
  readonly parentId: string;
  readonly sectionId: string;
  readonly stash: RepositoryStash;
}

export type BranchesSidebarRow =
  | BranchesSidebarRefRow
  | BranchesSidebarFolderRow
  | BranchesSidebarGroupRow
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
  | {
      readonly id: "detached-head";
      readonly kind: "detached";
      readonly label: string;
    }
  | {
      readonly id: "tag-details";
      readonly kind: "details";
      readonly row: BranchesSidebarRefRow;
    };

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
  tree: BranchesSidebarTreeOptions,
  stashes: readonly RepositoryStash[],
  currentBranch = activeHead(refs, activeWorktreePath)?.branch,
): readonly BranchesSidebarRow[] {
  const matches = refMatcher(query);
  const searching = query.trim().length > 0;
  const remoteNames = new Set(refs.remoteBranches.map(({ name }) => name));
  const hasRemotes =
    remoteNames.size > 0 || (refs.remoteProviders?.length ?? 0) > 0;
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
        ...(branch.upstream === undefined
          ? hasRemotes && !remoteNames.has(branch.name)
            ? { unpushed: true }
            : {}
          : { upstream: branch.upstream }),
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
  const inLocal = ({ name, settled }: LocalBranch) =>
    settled === undefined || name === currentBranch;
  const families = tree.view === "families" ? tree.families : undefined;
  const localBranches = refs.branches.filter(inLocal);
  const settledParents =
    families === undefined || searching
      ? []
      : settledAncestors(refs.branches, localBranches, families);
  const listedStashes = searching
    ? stashes.filter((stash) => matches(stash.name))
    : stashes;
  const sections: readonly SectionDraft[] = [
    {
      ...listed(localBranches, (local) =>
        localRefs([...local, ...settledParents]),
      ),
      sectionId: localBranchesSectionId,
      scope: "local",
      title: "Local",
      truncated: refs.truncated.branches,
    },
    {
      ...listed(
        refs.branches.filter((branch) => !inLocal(branch)),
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
          .filter((branch) => matches(`${remote}/${branch.name}`))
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

  const visibleSections = sections.filter(
    (section) =>
      (!searching || section.size > 0) &&
      (section.scope !== "local" ||
        section.size > 0 ||
        section.truncated ||
        currentBranch === undefined) &&
      ((section.scope !== "tags" && section.scope !== "settled") ||
        section.size > 0 ||
        section.truncated) &&
      (section.scope !== "stashes" || section.size > 0),
  );
  return visibleSections.flatMap((section, index): BranchesSidebarRow[] => {
    const expanded = searching || expandedSections.has(section.sectionId);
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
            id: stashRowId(stash.oid),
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
      ...(tree.view === "linear"
        ? refRows
        : families !== undefined && section.scope === "local"
          ? buildFamilyRows(refRows, families, tree.folders, searching)
          : buildBranchTree(refRows, tree.folders, {
              searching,
              keepOrder: section.scope === "tags",
            })),
    ];
  });
}

function settledAncestors(
  branches: readonly LocalBranch[],
  local: readonly LocalBranch[],
  { data }: FamilyOptions,
) {
  const parents = parentsOf(data);
  const listed = new Set(local.map(({ name }) => name));
  const above = new Set(
    local.flatMap(({ name }) => ancestorsOf(parents, name)),
  );
  return branches.filter(({ name }) => above.has(name) && !listed.has(name));
}

export function expansionOf(row: BranchesSidebarRow): boolean | undefined {
  if (row.kind === "stash") return undefined;
  if (row.kind !== "ref") return row.expanded;
  return row.family === undefined || row.family.children === 0
    ? undefined
    : row.family.expanded;
}

export function refSectionId(kind: RefKind) {
  return kindSections[kind];
}

export function branchesSidebarItems(
  rows: readonly BranchesSidebarRow[],
  draftSectionId: string | undefined,
  detailsRowId: string | undefined,
  detachedLabel?: string,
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
  const local = rows[0];
  if (
    detachedLabel !== undefined &&
    local?.kind === "section" &&
    local.sectionId === localBranchesSectionId &&
    local.expanded
  )
    items.splice(1, 0, {
      id: "detached-head",
      kind: "detached",
      label: detachedLabel,
    });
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

export const rowHeight = 28;

export function estimateItemHeight(item: BranchesSidebarItem | undefined) {
  if (item?.kind === "draft") return 40;
  if (item?.kind === "details") return 56;
  if (item?.kind === "row" && item.row.kind === "group") return groupRowHeight;
  if (item?.kind === "row" && item.row.kind === "ref" && item.row.family)
    return familyRowHeight(item.row.family);
  return rowHeight;
}

export function rowIndent(level: number) {
  return level < 2 ? 6 : 26 + (level - 2) * 12;
}

export function isSettledRowId(rowId: string | undefined) {
  return rowId?.startsWith(refRowId(settledSectionId, "")) === true;
}

export function refRowId(sectionId: string, name: string) {
  return `ref:${sectionId}:${name}`;
}

export function stashRowId(oid: string) {
  return `stash:${oid}`;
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
  const exact =
    matches.find((row) => row.name === name) ??
    matches.find((row) => refTargetName(row.target) === name);
  if (exact !== undefined) return exact.id;
  const rowIds = new Map(
    matches.map((row) => [historyRefKey(row.target), row.id]),
  );
  const active = activeHead(refs, activeWorktreePath)?.branch;
  const choice = searchBranches(
    refs,
    branchChoices(refs, activeWorktreePath, active),
    query,
  ).find(({ target }) => rowIds.has(historyRefKey(target)));
  const stashes = rows.filter((row) => row.kind === "stash");
  if (matches.length === 0 && stashes.length === 1) return stashes[0]?.id;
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
