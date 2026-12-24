import {
  IconArrowUp,
  IconBrandGit,
  IconFolderPlus,
  IconGitBranch,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { type JSX, type KeyboardEvent, type ReactNode, useRef } from "react";
import type { EnvironmentDirectoryEntry } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import type { RememberedRepository } from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "#web/components/ui/dialog.tsx";
import { FilterInput, Input } from "#web/components/ui/input.tsx";
import {
  directoryOptionId,
  listedDirectories,
  RepositoryDirectoryList,
} from "#web/features/repository-folder-picker/repository-directory-list.tsx";
import {
  folderName,
  isBareRepository,
  isRepository,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import {
  type FolderAction,
  type FolderPickerPurpose,
  type FolderStart,
  useFolderBrowser,
} from "#web/features/repository-folder-picker/use-folder-browser.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";

const actionLabels: Record<FolderAction, string> = {
  Open: "Open project",
  Enter: "Open folder",
  Initialize: "Initialize repository",
  Create: "Create repository",
  Choose: "Choose folder",
};

const runningLabels: Record<FolderAction, string> = {
  Open: "Opening…",
  Enter: "Open folder",
  Initialize: "Initializing…",
  Create: "Creating…",
  Choose: "Choose folder",
};

export function RepositoryFolderBrowser({
  title,
  environment,
  purpose,
  start = {},
}: {
  readonly title: string;
  readonly environment: {
    readonly available: boolean;
    readonly status: string;
  };
  readonly purpose: FolderPickerPurpose;
  readonly start?: FolderStart;
}): JSX.Element {
  const browser = useFolderBrowser(environment, purpose, start);
  const { directory, loading, query } = browser;
  const filterRef = useRef<HTMLInputElement>(null);
  const directories = listedDirectories(browser.entries);
  const selectedIndex = directories.findIndex(
    ({ path }) => path === browser.selectedPath,
  );
  const enterEntry =
    directories[selectedIndex] ??
    (query.trim() === "" ? undefined : directories[0]);
  const navigate = (path: string) => {
    browser.navigate(path);
    filterRef.current?.focus();
  };
  const openParent = () => {
    if (directory?.parentPath !== undefined) navigate(directory.parentPath);
  };

  const enter = (entry: EnvironmentDirectoryEntry) => {
    if (purpose._tag === "Open" && isBareRepository(entry))
      browser.select(entry.path);
    else navigate(entry.path);
  };
  const activate = (entry: EnvironmentDirectoryEntry) => {
    if (purpose._tag === "Open" && isRepository(entry))
      browser.open(entry.path);
    else enter(entry);
  };
  const moveSelection = (direction: -1 | 1) => {
    const nextIndex =
      selectedIndex < 0
        ? direction > 0
          ? 0
          : directories.length - 1
        : (selectedIndex + direction + directories.length) % directories.length;
    const next = directories[nextIndex];
    if (next === undefined) return;
    browser.select(next.path);
    requestAnimationFrame(() =>
      document.getElementById(directoryOptionId(nextIndex))?.focus(),
    );
  };
  const handleFilterKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") moveSelection(1);
    else if (event.key === "ArrowUp") moveSelection(-1);
    else if (event.key === "Enter" && enterEntry !== undefined)
      activate(enterEntry);
    else return;
    event.preventDefault();
  };

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border pr-3 pl-4">
        <DialogTitle className="min-w-0 flex-1 text-heading font-semibold">
          {title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Browse folders and choose one.
        </DialogDescription>
        <DialogClose
          aria-label="Close"
          className="grid size-8 place-items-center rounded-control text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <IconX aria-hidden="true" className="size-4" />
        </DialogClose>
      </header>

      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button
          aria-label="Parent directory"
          disabled={directory?.parentPath === undefined || loading}
          onClick={openParent}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <IconArrowUp aria-hidden="true" />
        </Button>
        <nav
          aria-label="Current directory"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-body whitespace-nowrap text-muted-foreground"
        >
          {directory?.breadcrumbs.map((breadcrumb, index) => (
            <span className="flex items-center gap-0.5" key={breadcrumb.path}>
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground/50">
                  /
                </span>
              ) : null}
              <button
                aria-current={
                  breadcrumb.path === directory.path ? "page" : undefined
                }
                className="rounded-control px-1.5 py-1 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:hover:bg-transparent"
                disabled={breadcrumb.path === directory.path || loading}
                onClick={() => navigate(breadcrumb.path)}
                ref={
                  breadcrumb.path === directory.path
                    ? scrollIntoReach
                    : undefined
                }
                type="button"
              >
                {breadcrumb.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="relative w-40 shrink-0">
          <IconSearch
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <FilterInput
            aria-label="Filter current directory"
            autoFocus
            className="h-8 pl-8 text-control sm:h-8"
            onChange={(event) => browser.filter(event.target.value)}
            onClear={() => browser.filter("")}
            onKeyDown={handleFilterKeyDown}
            placeholder="Filter"
            ref={filterRef}
            value={query}
          />
        </div>
      </div>

      <RepositoryDirectoryList
        enterPath={enterEntry?.path}
        entries={browser.entries}
        error={browser.directoryError}
        filtering={query.trim() !== ""}
        loading={loading}
        newFolder={browser.newFolder}
        onActivate={activate}
        onCancelNewFolder={() => {
          browser.cancelNewFolder();
          filterRef.current?.focus();
        }}
        onEnter={enter}
        onMove={moveSelection}
        onNameNewFolder={browser.nameNewFolder}
        onParent={openParent}
        onSelect={browser.select}
        onSubmitNewFolder={() => void browser.run()}
        selectedPath={browser.selectedPath}
        truncated={directory?.truncated ?? false}
      />

      <p
        aria-live="polite"
        className="shrink-0 px-4 text-meta whitespace-pre-line wrap-anywhere text-destructive not-empty:py-2"
      >
        {browser.selectionError}
      </p>
      <footer className="flex h-14 shrink-0 items-center gap-2 border-t border-border px-3">
        {purpose._tag === "Open" ? (
          <Button
            className="text-control"
            disabled={
              directory === undefined ||
              directory.repositoryPath !== undefined ||
              browser.newFolder !== undefined
            }
            onClick={() => browser.nameNewFolder("")}
            size="sm"
            type="button"
            variant="ghost"
          >
            <IconFolderPlus aria-hidden="true" />
            New repository
          </Button>
        ) : null}
        {purpose._tag === "Open" ? (
          <Button
            className="text-control"
            disabled={
              directory === undefined ||
              directory.repositoryPath !== undefined ||
              browser.initializes ||
              (selectedIndex >= 0 && browser.action !== "Enter")
            }
            onClick={browser.startInitializing}
            size="sm"
            type="button"
            variant="ghost"
          >
            <IconBrandGit aria-hidden="true" />
            Initialize repository
          </Button>
        ) : null}
        <span className="flex-1" />
        {browser.initializes ? (
          <div className="relative w-32 shrink-0">
            <IconGitBranch
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label="Initial branch"
              autoFocus={browser.initializing}
              className="h-8 pl-8 text-control sm:h-8"
              onChange={(event) => browser.setBranch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                void browser.run();
              }}
              value={browser.branch}
            />
          </div>
        ) : null}
        <DialogClose className="inline-flex h-8 items-center justify-center rounded-control border border-border px-3 text-control shadow-raised font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/30 max-[540px]:hidden">
          Cancel
        </DialogClose>
        <Button
          className="h-8 max-w-64 px-3 text-control sm:h-8"
          disabled={
            browser.targetPath === undefined ||
            browser.running ||
            loading ||
            (browser.initializes && browser.branch.trim() === "")
          }
          onClick={() => {
            void browser.run();
            if (browser.action === "Enter") filterRef.current?.focus();
          }}
          type="button"
        >
          <span className="truncate">
            {browser.running
              ? runningLabels[browser.action]
              : browser.targetPath === undefined || browser.action === "Enter"
                ? actionLabels[browser.action]
                : `${browser.action} ${folderName(browser.targetPath)}`}
          </span>
        </Button>
      </footer>
    </>
  );
}

function scrollIntoReach(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest", inline: "end" });
}

export function RepositoryFolderPicker({
  start,
  onOpenChange,
  onRepositoryOpened,
  open,
}: {
  readonly start: FolderStart;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRepositoryOpened: (repository: RememberedRepository) => void;
  readonly open: boolean;
}): JSX.Element | null {
  const { availability, connectionState, status } = useEnvironment().status;
  if (connectionState === "PairingRequired") return null;
  return (
    <FolderDialog onOpenChange={onOpenChange} open={open}>
      <RepositoryFolderBrowser
        environment={{ available: availability === "available", status }}
        purpose={{
          _tag: "Open",
          onRepositoryOpened: (repository) => {
            onRepositoryOpened(repository);
            onOpenChange(false);
          },
        }}
        start={start}
        title="Choose project"
      />
    </FolderDialog>
  );
}

export function FolderPicker({
  title,
  folder,
  onChosen,
  onOpenChange,
  open,
}: {
  readonly title: string;
  readonly folder: string | undefined;
  readonly onChosen: (path: string) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}): JSX.Element {
  const { availability, status } = useEnvironment().status;
  return (
    <FolderDialog onOpenChange={onOpenChange} open={open}>
      <RepositoryFolderBrowser
        environment={{ available: availability === "available", status }}
        purpose={{
          _tag: "Choose",
          onChosen: (path) => {
            onChosen(path);
            onOpenChange(false);
          },
        }}
        start={{ folder }}
        title={title}
      />
    </FolderDialog>
  );
}

function FolderDialog({
  children,
  onOpenChange,
  open,
}: {
  readonly children: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="flex h-[min(32rem,calc(100svh-2rem))] max-w-[46rem] flex-col overflow-hidden">
        {children}
      </DialogContent>
    </Dialog>
  );
}
