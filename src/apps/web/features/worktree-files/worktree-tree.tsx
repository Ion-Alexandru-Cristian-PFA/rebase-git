import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree } from "@pierre/trees/react";
import {
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WorktreeScope } from "#contracts/git/git-values.contract.ts";
import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import { WorktreeFilesApi } from "#contracts/worktree-files/worktree-files.contract.ts";
import {
  type Action,
  ActionMenuItems,
} from "#web/components/ui/action-menu.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "#web/components/ui/context-menu.tsx";
import { fileIcons } from "#web/components/ui/file-icon.tsx";
import { useBlameAction } from "#web/features/file-blame/file-blame.ts";
import { useFileHistoryAction } from "#web/features/file-history/file-history.ts";
import { usePathActions } from "#web/features/file-paths/path-actions.ts";
import { useShowChangeAction } from "#web/features/working-changes/show-change.ts";
import {
  folderAncestors,
  pathUpdates,
  readTreePaths,
  withFolders,
} from "#web/features/worktree-files/worktree-paths.ts";
import { useEnvironmentQueries } from "#web/platform/query/environment-query.ts";
import { describeFailure } from "#web/platform/query/request-failure.ts";

const treeCSS = `
  :host {
    --trees-bg-override: transparent;
    --trees-selected-bg-override: var(--sidebar-accent);
    --trees-hover-bg-override: color-mix(in oklab, var(--sidebar-accent) 75%, transparent);
    --trees-border-color-override: var(--sidebar-border);
    --trees-font-family-override: var(--font-sans);
    --trees-font-size-override: var(--text-body);
    --trees-fg-override: var(--sidebar-foreground);
  }
  button[data-type='item'] { border-radius: var(--radius-control, 6px); }
`;

export interface WorktreeTreeHandle {
  readonly moveToMatch: (step: 1 | -1) => void;
  readonly openMatch: () => void;
}

export function WorktreeTree({
  ref,
  scope,
  changes,
  matches,
  query,
  selected,
  hidden,
  active,
  onOpen,
}: {
  readonly ref: Ref<WorktreeTreeHandle>;
  readonly scope: WorktreeScope;
  readonly changes: RepositoryChanges | undefined;
  readonly matches: readonly string[];
  readonly query: string;
  readonly selected: string | null;
  readonly hidden: boolean;
  readonly active: boolean;
  readonly onOpen: (path: string) => void;
}) {
  const [loaded, setLoaded] = useState<readonly string[]>([""]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [revealed, setRevealed] = useState<string | null>(null);
  const revealing =
    selected === null || query !== "" || revealed === selected
      ? []
      : folderAncestors(selected);
  const folders = useEnvironmentQueries(
    WorktreeFilesApi.list,
    loaded.map((folder) => ({ ...scope, folder })),
    {
      enabled: ({ folder }) =>
        active &&
        (revealing.includes(folder) ||
          folderAncestors(`${folder}/`).every(
            (ancestor) => ancestor === "" || expanded.has(ancestor),
          )),
      changes: "index",
      staleTime: 0,
      refetchOnWindowFocus: true,
    },
  );
  const sources = folders.map((folder) => folder.data);
  const [tree, setTree] = useState(() =>
    readTreePaths(undefined, loaded, sources, matches),
  );
  const nextTree = readTreePaths(tree, loaded, sources, matches);
  if (nextTree !== tree) setTree(nextTree);
  const { paths, ignored } = tree;
  const status = useMemo(
    () => treeStatus(changes, ignored),
    [changes, ignored],
  );
  const open = useRef(onOpen);
  const echo = useRef(false);
  const folderPaths = useRef<readonly string[]>([]);
  useEffect(() => {
    open.current = onOpen;
  });
  const { model } = useFileTree({
    paths: [],
    density: "compact",
    flattenEmptyDirectories: true,
    initialExpansion: "closed",
    fileTreeSearchMode: "hide-non-matches",
    icons: fileIcons,
    search: false,
    unsafeCSS: treeCSS,
    onSelectionChange: (selection) => {
      const path = selection.at(-1);
      if (echo.current || path === undefined || path.endsWith("/")) return;
      open.current(path);
    },
  });
  const shown = useRef<readonly string[] | null>(null);
  useEffect(() => {
    folderPaths.current = paths.filter((path) => path.endsWith("/"));
    const previous = shown.current;
    shown.current = paths;
    if (previous === null) model.resetPaths(paths);
    else if (previous !== paths) {
      const updates = pathUpdates(previous, paths);
      if (updates.length > 0) model.batch(updates);
    }
  }, [model, paths]);
  useEffect(() => {
    model.setGitStatus(status);
  }, [model, status]);
  useEffect(() => {
    model.setSearch(query === "" ? null : query);
  }, [model, query]);
  const matchingFiles = () =>
    model.getSearchMatchingPaths().filter((path) => !path.endsWith("/"));
  const moved = useRef("");
  const showBestMatch = useEffectEvent(
    (searched: string, ranked: readonly string[]) => {
      if (moved.current === searched) return;
      moved.current = "";
      if (searched === "") return;
      const files = new Set(matchingFiles());
      const best = ranked.find((path) => files.has(path));
      if (best !== undefined) model.scrollToPath(best, { offset: "nearest" });
    },
  );
  useEffect(() => showBestMatch(query, matches), [query, matches]);
  useImperativeHandle(ref, () => ({
    moveToMatch: (step) => {
      const files = matchingFiles();
      const from = files.indexOf(model.getFocusedPath() ?? "");
      const next = files[from < 0 ? 0 : from + step];
      if (next === undefined) return;
      moved.current = query;
      model.scrollToPath(next, { offset: "nearest" });
    },
    openMatch: () => {
      const files = matchingFiles();
      const focused = model.getFocusedPath();
      const path = files.find((file) => file === focused) ?? files[0];
      if (path === undefined) return;
      echo.current = true;
      for (const other of model.getSelectedPaths())
        model.getItem(other)?.deselect();
      echo.current = false;
      model.getItem(path)?.select();
    },
  }));
  useEffect(
    () =>
      model.subscribe(() => {
        const expanded = folderPaths.current
          .filter((path) => {
            const item = model.getItem(path);
            return item !== null && "isExpanded" in item && item.isExpanded();
          })
          .map((path) => path.slice(0, -1));
        setLoaded((current) => withFolders(current, expanded));
        setExpanded((current) =>
          current.size === expanded.length &&
          expanded.every((folder) => current.has(folder))
            ? current
            : new Set(expanded),
        );
      }),
    [model],
  );
  useEffect(() => {
    if (query !== "") setRevealed(null);
    if (selected === null || query !== "" || revealed === selected) return;
    const ancestors = folderAncestors(selected);
    setLoaded((current) => withFolders(current, ancestors));
    const item = model.getItem(selected);
    if (item === null || !paths.includes(selected)) return;
    setRevealed(selected);
    echo.current = true;
    for (const folder of ancestors.slice(1)) {
      const parent = model.getItem(`${folder}/`);
      if (parent !== null && "expand" in parent) parent.expand();
    }
    if (!model.getSelectedPaths().includes(selected)) {
      for (const path of model.getSelectedPaths())
        model.getItem(path)?.deselect();
      item.select();
    }
    model.scrollToPath(selected, { offset: "nearest" });
    echo.current = false;
  }, [model, selected, revealed, query, paths]);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const actions = useRowActions(scope.worktreePath, changes, ignored);
  const failed = folders.find(
    ({ error }, index) =>
      error !== null &&
      (loaded[index] === "" || paths.includes(`${loaded[index]}/`)),
  )?.error;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<div className="min-h-0 flex-1" hidden={hidden} />}
        onContextMenu={(event) =>
          setMenuPath(rowPath(event.nativeEvent.composedPath()))
        }
      >
        {failed ? (
          <p role="alert" className="p-3 text-body">
            {describeFailure(failed)}
          </p>
        ) : null}
        <FileTree
          model={model}
          aria-label="Worktree files"
          className="h-full min-h-0"
        />
      </ContextMenuTrigger>
      {menuPath === null ? null : (
        <ContextMenuContent className="w-max min-w-48 max-w-md">
          <ActionMenuItems actions={actions(menuPath)} />
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

function useRowActions(
  worktreePath: string,
  changes: RepositoryChanges | undefined,
  ignored: readonly string[],
) {
  const fileHistory = useFileHistoryAction();
  const blame = useBlameAction();
  const showChange = useShowChangeAction();
  const pathActions = usePathActions(worktreePath);
  return (path: string): readonly Action[] => {
    const folder = path.endsWith("/");
    const name = folder ? path.slice(0, -1) : path;
    const change = [...(changes?.unstaged ?? []), ...(changes?.staged ?? [])]
      .filter((file) => file.path === name)
      .map((file) => file.status);
    const committed =
      !change.includes("?") &&
      !change.includes("A") &&
      !ignored.some(
        (entry) =>
          entry === path || (entry.endsWith("/") && path.startsWith(entry)),
      );
    return [
      ...(folder || !committed ? [] : fileHistory([name])),
      ...(folder || !committed ? [] : blame([name], null)),
      ...(folder || change.length === 0 ? [] : [showChange(name)]),
      ...pathActions([name], true),
    ];
  };
}

function treeStatus(
  changes: RepositoryChanges | undefined,
  ignored: readonly string[],
): readonly GitStatusEntry[] {
  const files = [...(changes?.staged ?? []), ...(changes?.unstaged ?? [])];
  return [
    ...files.map(({ path, status }) => ({
      path,
      status:
        status === "?"
          ? ("untracked" as const)
          : status === "A"
            ? ("added" as const)
            : status === "D"
              ? ("deleted" as const)
              : status === "R"
                ? ("renamed" as const)
                : ("modified" as const),
    })),
    ...ignored.map((path) => ({ path, status: "ignored" as const })),
  ];
}

function rowPath(path: readonly EventTarget[]) {
  for (const node of path)
    if (node instanceof HTMLElement && node.dataset.itemPath)
      return node.dataset.itemPath;
  return null;
}
