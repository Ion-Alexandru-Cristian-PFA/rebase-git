import type {
  BranchDetails,
  RepositoryBranchDetails,
} from "#contracts/branch-details/branch-details.contract.ts";
import type { RowHierarchy } from "#web/features/branches-sidebar/branch-tree.ts";

export interface DetailOptions {
  readonly data: RepositoryBranchDetails;
  readonly groups: boolean;
}

export interface RowDetails {
  readonly branch: BranchDetails | undefined;
  readonly trunk: string | undefined;
  readonly group: string | undefined;
  readonly last: boolean;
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
}

interface DetailedRef {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly sectionId: string;
}

type Detailed<Ref> = Ref &
  RowHierarchy & {
    readonly parentId: string;
    readonly details: RowDetails;
  };

export const groupRowHeight = 36;

export function detailedRowHeight({ group, last }: RowDetails) {
  return group !== undefined && last ? 61 : 55;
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
  const order = ({ current, name }: Ref) =>
    name === data.trunk
      ? Number.POSITIVE_INFINITY
      : current
        ? Number.MAX_VALUE
        : (branches.get(name)?.committedAt ?? 0);
  const ordered = refs
    .map((ref) => ({ ref, at: order(ref) }))
    .sort((left, right) => (left.at === right.at ? 0 : right.at - left.at))
    .map(({ ref }) => ref);
  const byGroup = Map.groupBy(ordered, ({ name }) => groupOf(name));
  const loose = byGroup.get(undefined) ?? [];
  const trunkRows = loose[0]?.name === data.trunk ? loose.slice(0, 1) : [];
  const named = [...byGroup].flatMap(([name, members]) =>
    name === undefined ? [] : [{ name, members }],
  );
  const setSize = named.length + loose.length;
  const detailed = (
    ref: Ref,
    hierarchy: RowHierarchy & { readonly parentId: string },
    group?: string,
  ): Detailed<Ref> => ({
    ...ref,
    ...hierarchy,
    details: {
      branch: branches.get(ref.name),
      trunk: data.trunk,
      group,
      last: hierarchy.position === hierarchy.setSize,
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
        members: data.branches.flatMap((branch) =>
          branch.group === name ? [branch.name] : [],
        ),
        visible: members.length,
        expanded,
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
