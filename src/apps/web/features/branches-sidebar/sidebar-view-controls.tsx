import { IconList, IconListTree, IconSearch, IconX } from "@tabler/icons-react";
import { type JSX, type KeyboardEvent, type RefObject, useMemo } from "react";
import { z } from "zod";
import { Button } from "#web/components/ui/button.tsx";
import { Input } from "#web/components/ui/input.tsx";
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

export const branchViewOptions = [
  { value: "linear", label: "List view", Icon: IconList },
  { value: "tree", label: "Tree view", Icon: IconListTree },
] as const;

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
    <div className="flex h-8.5 min-w-0 flex-1 items-center gap-0.5 overflow-hidden rounded-control border border-input bg-field pr-1 pl-3 transition-colors has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/30 sm:h-7.5">
      <IconSearch
        aria-hidden="true"
        className="pointer-events-none size-4 shrink-0 text-muted-foreground"
      />
      <Input
        aria-activedescendant={
          targetRowId === undefined ? undefined : rowElementId(targetRowId)
        }
        aria-controls={treeElementId}
        aria-label="Filter branches"
        className="h-full min-w-0 flex-1 border-0 bg-transparent px-1.5 focus-visible:ring-0 sm:h-full dark:bg-transparent"
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Filter branches"
        ref={inputRef}
        value={query}
      />
      {query === "" ? null : (
        <Button
          aria-label="Clear filter"
          className="shrink-0 text-muted-foreground"
          onClick={() => {
            onQueryChange("");
            inputRef.current?.focus();
          }}
          size="icon-xs"
          type="button"
          variant="ghost"
        >
          <IconX aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

function decodeView(saved: unknown): BranchesSidebarView {
  return saved === "linear" ? "linear" : "tree";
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
