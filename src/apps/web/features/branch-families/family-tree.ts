import type {
  BranchFamilies,
  FamilyBranch,
} from "#contracts/branch-families/branch-families.contract.ts";
import type { RowHierarchy } from "#web/features/branches-sidebar/branch-tree.ts";

export interface FamilyOptions {
  readonly data: BranchFamilies;
  readonly groups: boolean;
}

export interface FamilyPlace {
  readonly look: "trunk" | "card" | "heading" | "child";
  readonly branch: FamilyBranch | undefined;
  readonly children: number;
  readonly expanded: boolean;
  readonly lines: readonly boolean[];
}

export interface BranchesSidebarGroupRow extends RowHierarchy {
  readonly kind: "group";
  readonly id: string;
  readonly sectionId: string;
  readonly parentId: string;
  readonly name: string;
  readonly members: readonly string[];
  readonly expanded: boolean;
}

interface FamilyRef {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  readonly sectionId: string;
}

type Placed<Ref> = Ref &
  RowHierarchy & {
    readonly parentId: string;
    readonly family: FamilyPlace;
  };

type FamilyNode<Ref> =
  | { readonly kind: "branch"; readonly ref: Ref }
  | {
      readonly kind: "group";
      readonly name: string;
      readonly members: readonly Ref[];
    };

export const groupRowHeight = 36;
const familyRowHeights: Record<FamilyPlace["look"], number> = {
  trunk: 36,
  card: 82,
  heading: 36,
  child: 55,
};

export function familyRowHeight({ look }: FamilyPlace) {
  return familyRowHeights[look];
}

export function familyId(name: string) {
  return `family:${name}`;
}

export function groupId(name: string) {
  return `group:${name}`;
}

export function buildFamilyRows<Ref extends FamilyRef>(
  refs: readonly Ref[],
  { data, groups }: FamilyOptions,
  folders: ReadonlyMap<string, boolean>,
  searching: boolean,
): readonly (Placed<Ref> | BranchesSidebarGroupRow)[] {
  const [first] = refs;
  if (first === undefined) return [];
  const { sectionId } = first;
  const shown = new Set(refs.map(({ name }) => name));
  const branches = new Map(
    data.branches.map((branch) => [branch.name, branch]),
  );
  const parents = parentsOf(data);
  const groupOf = (name: string) =>
    groups ? branches.get(name)?.group : undefined;
  const homeOf = ({ name }: Ref) => {
    const parent = ancestorsOf(parents, name).find((above) => shown.has(above));
    const group = groupOf(name);
    return group === undefined ||
      (parent !== undefined && groupOf(parent) === group)
      ? parent && familyId(parent)
      : groupId(group);
  };
  const homes = Map.groupBy(refs, homeOf);
  const childrenOf = ({ name }: Ref) => homes.get(familyId(name)) ?? [];
  const activities = new Map<string, number>();
  const activityOf = (ref: Ref): number => {
    const known = activities.get(ref.name);
    if (known !== undefined) return known;
    const activity = ref.current
      ? Number.POSITIVE_INFINITY
      : Math.max(
          branches.get(ref.name)?.committedAt ?? 0,
          ...childrenOf(ref).map(activityOf),
        );
    activities.set(ref.name, activity);
    return activity;
  };
  const latestFirst = (left: Ref, right: Ref) =>
    compareActivity(activityOf(left), activityOf(right));
  const top = homes.get(undefined) ?? [];
  const trunk = top.find(({ name }) => name === data.trunk);
  const nodes: readonly FamilyNode<Ref>[] = [
    ...(trunk === undefined ? [] : [{ kind: "branch", ref: trunk } as const]),
    ...[...homes]
      .flatMap(([home, members]) => {
        const name = home?.startsWith(groupId(""))
          ? home.slice(groupId("").length)
          : undefined;
        return name === undefined
          ? []
          : [{ kind: "group", name, members } as const];
      })
      .sort((left, right) =>
        compareActivity(
          Math.max(...left.members.map(activityOf)),
          Math.max(...right.members.map(activityOf)),
        ),
      ),
    ...top
      .filter((ref) => ref !== trunk)
      .sort(latestFirst)
      .map((ref) => ({ kind: "branch", ref }) as const),
  ];
  const rows: (Placed<Ref> | BranchesSidebarGroupRow)[] = [];
  const isExpanded = (id: string) => searching || (folders.get(id) ?? true);
  const addBranch = (
    ref: Ref,
    hierarchy: RowHierarchy & { readonly parentId: string },
    lines: readonly boolean[],
  ) => {
    const children = childrenOf(ref).toSorted(latestFirst);
    const expanded = isExpanded(familyId(ref.name));
    rows.push({
      ...ref,
      ...hierarchy,
      family: {
        look:
          ref === trunk
            ? "trunk"
            : lines.length > 0
              ? "child"
              : children.length > 0
                ? "heading"
                : "card",
        branch: branches.get(ref.name),
        children: children.length,
        expanded,
        lines,
      },
    });
    if (expanded) addChildren(children, ref.id, hierarchy.level + 1, lines);
  };
  const addChildren = (
    children: readonly Ref[],
    parentId: string,
    level: number,
    lines: readonly boolean[],
  ) => {
    for (const [index, child] of children.entries())
      addBranch(
        child,
        { level, parentId, position: index + 1, setSize: children.length },
        [...lines, index < children.length - 1],
      );
  };
  for (const [index, node] of nodes.entries()) {
    const hierarchy = {
      level: 2,
      parentId: `section:${sectionId}`,
      position: index + 1,
      setSize: nodes.length,
    };
    if (node.kind === "branch") {
      addBranch(node.ref, hierarchy, []);
      continue;
    }
    const id = groupId(node.name);
    const expanded = isExpanded(id);
    rows.push({
      ...hierarchy,
      kind: "group",
      id,
      sectionId,
      name: node.name,
      members: data.branches.flatMap(({ name, group }) =>
        group === node.name ? [name] : [],
      ),
      expanded,
    });
    if (expanded) addChildren(node.members.toSorted(latestFirst), id, 3, []);
  }
  return rows;
}

export function parentsOf({ branches }: BranchFamilies) {
  return new Map(branches.map(({ name, parent }) => [name, parent]));
}

export function ancestorsOf(
  parents: ReturnType<typeof parentsOf>,
  name: string,
): readonly string[] {
  const parent = parents.get(name);
  return parent === undefined ? [] : [parent, ...ancestorsOf(parents, parent)];
}

export function familyLine(
  data: BranchFamilies,
  name: string,
  madeFrom: string | undefined,
): readonly string[] {
  const parents = parentsOf(data);
  return madeFrom === undefined
    ? [name, ...ancestorsOf(parents, name)]
    : [name, madeFrom, ...ancestorsOf(parents, madeFrom)];
}

function compareActivity(left: number, right: number) {
  return left === right ? 0 : right - left;
}
