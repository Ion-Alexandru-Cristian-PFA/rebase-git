import type { RepositoryBranchDetails } from "#contracts/branch-details/branch-details.contract.ts";
import type { RowHierarchy } from "#web/features/branches-sidebar/branch-tree.ts";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";

export interface DetailOptions {
  readonly data: RepositoryBranchDetails;
  readonly groups: boolean;
}

export interface RowDetails {
  readonly group: string | undefined;
  readonly last: boolean;
  readonly folder: string | undefined;
}

export interface BranchesSidebarGroupRow extends RowHierarchy {
  readonly kind: "group";
  readonly id: string;
  readonly sectionId: string;
  readonly parentId: string;
  readonly name: string;
  readonly members: readonly string[];
  readonly visible: number;
  readonly expanded: boolean;
  readonly above: string | undefined;
  readonly below: string | undefined;
}

interface DetailedRef {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly sectionId: string;
  readonly checkout?: {
    readonly kind: "repository" | "worktree";
    readonly path: string;
  };
}

type Detailed<Ref> = Ref &
  RowHierarchy & {
    readonly parentId: string;
    readonly details: RowDetails;
  };

export const groupRowHeight = 36;

export function detailedRowHeight(name: string, details: RowDetails) {
  const height = isOneLine(name, details) ? 36 : 55;
  return details.group !== undefined && details.last ? height + 6 : height;
}

export function isOneLine(name: string, { folder }: RowDetails) {
  return !name.includes("/") && folder === undefined;
}

export function groupId(name: string) {
  return `group:${name}`;
}

export function buildDetailedRows<Ref extends DetailedRef>(
  refs: readonly Ref[],
  { data, groups }: DetailOptions,
  folders: ReadonlyMap<string, boolean>,
  searching: boolean,
): readonly (Detailed<Ref> | BranchesSidebarGroupRow)[] {
  const branches = new Map(
    data.branches.map((branch) => [branch.name, branch]),
  );
  const groupOf = (name: string) =>
    groups && name !== data.trunk ? branches.get(name)?.group : undefined;
  const createdAt = ({ name }: Ref) =>
    name === data.trunk
      ? Number.POSITIVE_INFINITY
      : (branches.get(name)?.createdAt ?? 0);
  const ordered = refs
    .map((ref) => ({ ref, at: createdAt(ref) }))
    .sort((left, right) => (left.at === right.at ? 0 : right.at - left.at))
    .map(({ ref }) => ref);
  const byGroup = Map.groupBy(ordered, ({ name }) => groupOf(name));
  const loose = byGroup.get(undefined) ?? [];
  const membersOf = Map.groupBy(data.branches, ({ group }) => group);
  const trunkRows = loose[0]?.name === data.trunk ? loose.slice(0, 1) : [];
  const named = data.groups.flatMap((name) => {
    const members = byGroup.get(name);
    return members === undefined ? [] : [{ name, members }];
  });
  const setSize = named.length + loose.length;
  const detailed = (
    ref: Ref,
    hierarchy: RowHierarchy & { readonly parentId: string },
    group?: string,
  ): Detailed<Ref> => ({
    ...ref,
    ...hierarchy,
    details: {
      group,
      last: hierarchy.position === hierarchy.setSize,
      folder: checkoutFolder(ref),
    },
  });
  const looseRow = (ref: Ref, position: number) =>
    detailed(ref, {
      level: 2,
      parentId: `section:${ref.sectionId}`,
      position,
      setSize,
    });
  return [
    ...trunkRows.map((ref) => looseRow(ref, 1)),
    ...named.flatMap(({ name, members }, index) => {
      const id = groupId(name);
      const sectionId = members[0]?.sectionId ?? "";
      const expanded = searching || (folders.get(id) ?? true);
      const group: BranchesSidebarGroupRow = {
        kind: "group",
        id,
        sectionId,
        parentId: `section:${sectionId}`,
        level: 2,
        position: trunkRows.length + index + 1,
        setSize,
        name,
        members: (membersOf.get(name) ?? []).map((branch) => branch.name),
        visible: members.length,
        expanded,
        above: named[index - 1]?.name,
        below: named[index + 1]?.name,
      };
      return [
        group,
        ...(expanded
          ? members.map((ref, at) =>
              detailed(
                ref,
                {
                  level: 3,
                  parentId: id,
                  position: at + 1,
                  setSize: members.length,
                },
                name,
              ),
            )
          : []),
      ];
    }),
    ...loose
      .slice(trunkRows.length)
      .map((ref, index) =>
        looseRow(ref, trunkRows.length + named.length + index + 1),
      ),
  ];
}

function checkoutFolder({ checkout, current }: DetailedRef) {
  return checkout === undefined || (current && checkout.kind === "repository")
    ? undefined
    : worktreeName(checkout.path);
}
