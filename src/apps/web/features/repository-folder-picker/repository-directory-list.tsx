import {
  IconBrandGit,
  IconFile,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
} from "@tabler/icons-react";
import { type JSX, type KeyboardEvent, type ReactNode, useId } from "react";
import type { EnvironmentDirectoryEntry } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import { isRepository } from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { isPressed } from "#web/lib/keys.ts";
import { revealHiddenOption } from "#web/lib/reveal-option.ts";
import { cn } from "#web/lib/utils.ts";

export function RepositoryDirectoryList({
  entries,
  enterPath,
  error,
  filtering,
  loading,
  newFolder,
  onActivate,
  onCancelNewFolder,
  onEnter,
  onMove,
  onNameNewFolder,
  onParent,
  onSelect,
  onSubmitNewFolder,
  selectedPath,
  truncated,
}: {
  readonly entries: readonly EnvironmentDirectoryEntry[];
  readonly enterPath: string | undefined;
  readonly error: string | undefined;
  readonly filtering: boolean;
  readonly loading: boolean;
  readonly newFolder: string | undefined;
  readonly onActivate: (entry: EnvironmentDirectoryEntry) => void;
  readonly onCancelNewFolder: () => void;
  readonly onEnter: (entry: EnvironmentDirectoryEntry) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onNameNewFolder: (name: string) => void;
  readonly onSubmitNewFolder: () => void;
  readonly onParent: () => void;
  readonly onSelect: (path: string) => void;
  readonly selectedPath: string | undefined;
  readonly truncated: boolean;
}): JSX.Element {
  const directories = listedDirectories(entries);
  const repositories = directories.filter(isRepository);
  const folders = [
    ...directories.filter((entry) => !isRepository(entry)),
    ...entries.filter((entry) => entry.type === "file"),
  ];

  const tabStop = (
    directories.find(({ path }) => path === (selectedPath ?? enterPath)) ??
    directories[0]
  )?.path;

  const row = (entry: EnvironmentDirectoryEntry) => {
    if (entry.type === "file") {
      return (
        <div
          className={cn(rowClassName(false), "hover:bg-transparent")}
          key={entry.path}
        >
          <EntryName entry={entry} />
        </div>
      );
    }
    const selected = selectedPath === entry.path;
    return (
      <button
        aria-pressed={selected}
        className={cn(
          rowClassName(selected),
          entry.path === enterPath && "bg-foreground/[.05]",
        )}
        id={directoryOptionId(directories.indexOf(entry))}
        key={entry.path}
        onClick={() => onSelect(entry.path)}
        onFocus={() => {
          if (!selected) onSelect(entry.path);
        }}
        tabIndex={entry.path === tabStop ? 0 : -1}
        onDoubleClick={() => onActivate(entry)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            onMove(event.key === "ArrowDown" ? 1 : -1);
            return;
          }
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            onParent();
            return;
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            onEnter(entry);
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (confirmsRow(event, event.currentTarget)) onActivate(entry);
          }
        }}
        type="button"
      >
        <EntryName entry={entry} />
      </button>
    );
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {loading ? (
        <DirectoryMessage>Loading directory…</DirectoryMessage>
      ) : error !== undefined ? (
        <DirectoryMessage>{error}</DirectoryMessage>
      ) : newFolder === undefined && entries.length === 0 && filtering ? (
        <DirectoryMessage>No matching folders</DirectoryMessage>
      ) : newFolder === undefined && entries.length === 0 ? (
        <DirectoryMessage>
          <IconFolderOpen
            aria-hidden="true"
            className="size-6 text-muted-foreground/60"
            stroke={1.5}
          />
          This folder is empty
        </DirectoryMessage>
      ) : (
        <>
          {newFolder === undefined ? null : (
            <div className={cn(rowClassName(true), "mt-2")}>
              <IconFolderPlus
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <input
                aria-label="Repository name"
                ref={focusOnMount}
                className="h-7 w-64 min-w-0 rounded-control border border-ring bg-transparent px-2 text-body text-foreground outline-none"
                onChange={(event) => onNameNewFolder(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (!event.repeat && isPressed("Enter", event))
                      onSubmitNewFolder();
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    onCancelNewFolder();
                  }
                }}
                value={newFolder}
              />
            </div>
          )}
          <EntrySection alone={folders.length === 0} label="Repositories">
            {repositories.map(row)}
          </EntrySection>
          <EntrySection alone={repositories.length === 0} label="Folders">
            {folders.map(row)}
          </EntrySection>
        </>
      )}
      {truncated && !loading && error === undefined ? (
        <p className="px-3 py-2 text-meta text-muted-foreground">
          Not all folders shown
        </p>
      ) : null}
    </div>
  );
}

export function listedDirectories(
  entries: readonly EnvironmentDirectoryEntry[],
) {
  const directories = entries.filter(({ type }) => type === "directory");
  return [
    ...directories.filter(isRepository),
    ...directories.filter((entry) => !isRepository(entry)),
  ];
}

function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}

export function directoryOptionId(index: number) {
  return `repository-directory-option-${index}`;
}

function EntrySection({
  children,
  label,
  alone,
}: {
  readonly children: readonly ReactNode[];
  readonly alone: boolean;
  readonly label: string;
}) {
  const id = useId();
  if (children.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mb-2">
      <h3
        className={
          alone
            ? "sr-only"
            : "flex h-8 items-end px-3 pb-1.5 text-meta font-medium text-muted-foreground"
        }
        id={id}
      >
        {label}
      </h3>
      {children}
    </section>
  );
}

function EntryName({ entry }: { readonly entry: EnvironmentDirectoryEntry }) {
  const Icon = isRepository(entry)
    ? IconBrandGit
    : entry.type === "directory"
      ? IconFolder
      : IconFile;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <Icon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span
        className={cn(
          "truncate",
          entry.type === "file" && "text-muted-foreground",
        )}
      >
        {entry.name}
      </span>
      <span className="sr-only"> {entry.kind}</span>
    </span>
  );
}

function DirectoryMessage({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-3 px-4 text-center text-body text-muted-foreground">
      {children}
    </div>
  );
}

function rowClassName(selected: boolean) {
  return cn(
    "flex h-9 w-full items-center gap-2.5 rounded-control px-3 text-left text-body text-foreground outline-none",
    "hover:bg-foreground/[.05] focus-ring",
    selected && "menu-selected hover:bg-(--popover-selected)",
  );
}

export function confirmsRow(
  event: KeyboardEvent<HTMLElement>,
  row: Element | null,
) {
  return !event.repeat && isPressed("Enter", event) && !revealHiddenOption(row);
}
