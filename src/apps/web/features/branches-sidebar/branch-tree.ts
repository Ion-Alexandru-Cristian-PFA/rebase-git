export interface RowHierarchy {
  readonly level: number;
  readonly position: number;
  readonly setSize: number;
}

export interface BranchesSidebarFolderRow extends RowHierarchy {
  readonly kind: "folder";
  readonly id: string;
  readonly sectionId: string;
  readonly parentId: string;
  readonly path: string;
  readonly label: string;
  readonly expanded: boolean;
}

interface TreeRef {
  readonly name: string;
  readonly sectionId: string;
  readonly current: boolean;
}

type BranchTreeNode<Ref extends TreeRef> =
  | {
      readonly kind: "ref";
      readonly label: string;
      readonly row: Ref;
    }
  | {
      readonly kind: "folder";
      readonly label: string;
      readonly path: string;
      readonly children: Map<string, BranchTreeNode<Ref>>;
    };

const openFoldersUpTo = 20;
const labelOrder = new Intl.Collator(undefined, { numeric: true });

interface TreeOrder {
  readonly searching: boolean;
  readonly keepOrder: boolean;
}

export function buildBranchTree<Ref extends TreeRef>(
  refs: readonly Ref[],
  folders: ReadonlyMap<string, boolean>,
  order: TreeOrder,
): readonly (Ref | BranchesSidebarFolderRow)[] {
  const pinned = refs.find(({ current }) => current);
  const root = new Map<string, BranchTreeNode<Ref>>();
  for (const row of refs) if (row !== pinned) insertBranch(root, row);
  const first = refs[0];
  if (first === undefined) return [];
  const openAtFirst = refs.length <= openFoldersUpTo;
  return flattenBranchTree(root, pinned, first.sectionId, folders, {
    ...order,
    openAtFirst,
  });
}

function insertBranch<Ref extends TreeRef>(
  root: Map<string, BranchTreeNode<Ref>>,
  row: Ref,
) {
  const parts = row.name.split("/");
  let children = root;
  let path = "";
  for (const [index, label] of parts.entries()) {
    if (index === parts.length - 1) {
      children.set(`ref:${label}`, { kind: "ref", label, row });
      return;
    }
    path = path === "" ? label : `${path}/${label}`;
    const key = `folder:${label}`;
    let node = children.get(key);
    if (node?.kind !== "folder") {
      node = {
        kind: "folder",
        label,
        path,
        children: new Map(),
      };
      children.set(key, node);
    }
    children = node.children;
  }
}

function flattenBranchTree<Ref extends TreeRef>(
  root: ReadonlyMap<string, BranchTreeNode<Ref>>,
  pinned: Ref | undefined,
  sectionId: string,
  folders: ReadonlyMap<string, boolean>,
  {
    searching,
    keepOrder,
    openAtFirst,
  }: TreeOrder & { readonly openAtFirst: boolean },
): readonly (Ref | BranchesSidebarFolderRow)[] {
  const rows: (Ref | BranchesSidebarFolderRow)[] = [];
  const parentId = `section:${sectionId}`;
  if (pinned !== undefined)
    rows.push({
      ...pinned,
      level: 2,
      parentId,
      position: 1,
      setSize: root.size + 1,
    });
  appendChildren(root, parentId, 2, rows.length);
  return rows;

  function appendChildren(
    children: ReadonlyMap<string, BranchTreeNode<Ref>>,
    parentId: string,
    level: number,
    before = 0,
  ) {
    const sorted = [...children.values()].sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === "folder" ? -1 : 1;
      if (keepOrder && left.kind === "ref") return 0;
      return labelOrder.compare(left.label, right.label);
    });
    for (const [index, node] of sorted.entries()) {
      const hierarchy = {
        level,
        parentId,
        position: before + index + 1,
        setSize: before + sorted.length,
      };
      if (node.kind === "ref") {
        rows.push({ ...node.row, ...hierarchy, label: node.label });
        continue;
      }
      const id = `folder:${sectionId}:${node.path}`;
      const expanded = searching || (folders.get(id) ?? openAtFirst);
      const folder: BranchesSidebarFolderRow = {
        ...hierarchy,
        id,
        kind: "folder",
        label: node.label,
        path: node.path,
        sectionId,
        expanded,
      };
      rows.push(folder);
      if (expanded) appendChildren(node.children, id, level + 1);
    }
  }
}
