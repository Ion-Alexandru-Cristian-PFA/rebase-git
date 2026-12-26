import { type JSX, type KeyboardEvent, type RefObject, useMemo } from "react";
import { z } from "zod";
import { SearchInput } from "#web/components/ui/input.tsx";
import { rowElementId } from "#web/features/branches-sidebar/branches-sidebar-rows.tsx";
import {
  type BranchesSidebarView,
  defaultExpandedSections,
} from "#web/features/branches-sidebar/branches-sidebar-state.ts";
import { treeElementId } from "#web/features/branches-sidebar/docked-tree.tsx";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

export function useBranchesSidebarView() {
  const store = useStoredStore("rebase:branches-view:v1", decodeView);
  return [useStore(store), store.set] as const;
}

export function useOpenRows() {
  const { environmentId = "" } = useEnvironment();
  const repository = useRepositoryScope()?.logicalRepositoryId ?? "";
  const store = useStoredStore(
    `rebase:branches-open:v1:${environmentId}:${repository}`,
    decodeOpenRows,
  );
  const open = useStore(store);
  const sections = useMemo(() => new Set(open.sections), [open]);
  const folders = useMemo(() => new Map(Object.entries(open.folders)), [open]);
  return {
    sections,
    folders,
    setSection: (sectionId: string, expanded: boolean) => {
      const current = store.getSnapshot();
      const others = current.sections.filter((id) => id !== sectionId);
      store.set({
        ...current,
        sections: expanded ? [...others, sectionId] : others,
      });
    },
    setFolders: (folderIds: readonly string[], expanded: boolean) => {
      const current = store.getSnapshot();
      store.set({
        ...current,
        folders: {
          ...current.folders,
          ...Object.fromEntries(folderIds.map((id) => [id, expanded])),
        },
      });
    },
  };
}

export function BranchesSidebarFilter({
  inputRef,
  onKeyDown,
  onQueryChange,
  query,
  targetRowId,
}: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly onQueryChange: (query: string) => void;
  readonly query: string;
  readonly targetRowId: string | undefined;
}): JSX.Element {
  return (
    <SearchInput
      aria-activedescendant={
        targetRowId === undefined ? undefined : rowElementId(targetRowId)
      }
      aria-controls={treeElementId}
      aria-label="Filter branches, tags and stashes"
      className="flex-1"
      onChange={(event) => onQueryChange(event.target.value)}
      onClear={() => onQueryChange("")}
      onKeyDown={onKeyDown}
      placeholder="Filter"
      ref={inputRef}
      value={query}
    />
  );
}

function decodeView(saved: unknown): BranchesSidebarView {
  return saved === "linear" || saved === "families" ? saved : "tree";
}

const OpenRows = z.object({
  sections: z.array(z.string()),
  folders: z.record(z.string(), z.boolean()),
});

function decodeOpenRows(saved: unknown): z.infer<typeof OpenRows> {
  const { success, data } = OpenRows.safeParse(saved);
  return success
    ? data
    : { sections: [...defaultExpandedSections], folders: {} };
}
