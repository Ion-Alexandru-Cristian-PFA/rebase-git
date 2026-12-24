import {
  IconDownload,
  IconFolderOpen,
  IconFolderPlus,
  IconSearch,
} from "@tabler/icons-react";
import {
  type JSX,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import type { EnvironmentDirectory } from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import {
  RepositoryCatalogApi,
  type RepositoryCatalogEntry,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { cloneDestinationId } from "#web/features/open-project/clone-line.tsx";
import {
  HostRepositoriesGroup,
  UrlGroup,
} from "#web/features/open-project/clone-sources.tsx";
import { OpenProjectToolbar } from "#web/features/open-project/open-project-toolbar.tsx";
import {
  FolderResult,
  OpenProjectSectionHeading,
  openProjectItemId,
  ProjectList,
} from "#web/features/open-project/project-list.tsx";
import { useOpenProjectResults } from "#web/features/open-project/use-open-project-results.ts";
import { catalogWith } from "#web/features/repository-catalog/use-repository-catalog.ts";
import { RepositoryFolderPicker } from "#web/features/repository-folder-picker/repository-folder-browser.tsx";
import {
  parentFolder,
  repositorySelectionError,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import type { FolderStart } from "#web/features/repository-folder-picker/use-folder-browser.ts";
import { useEnvironment } from "#web/platform/query/environment-context.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export function OpenProjectScreen({
  onClose,
  onOpenRepository,
  onOpenSettings,
  onRepositoryRemembered,
}: {
  readonly onClose?: (() => void) | undefined;
  readonly onOpenRepository: (
    repository: RepositoryCatalogEntry,
    worktreePath?: string,
  ) => void;
  readonly onRepositoryRemembered: (repository: RepositoryCatalogEntry) => void;
  readonly onOpenSettings: (repositoryId: string) => void;
}): JSX.Element {
  const environmentStatus = useEnvironment().status;
  const available = environmentStatus.availability === "available";
  const [picker, setPicker] = useState<FolderStart>();
  const [cloning, setCloning] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [query, setQuery] = useState("");
  const [chosenKey, setChosenKey] = useState<string>();
  const [expandedKey, setExpandedKey] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    projects,
    hiddenProjectCount,
    groups,
    pastedUrl,
    keyboardItems,
    hasCloneSources,
    firstRun,
    folder,
    folderError,
    folderLoading,
    recentPath,
  } = useOpenProjectResults(query, showAllProjects, collapsedGroupIds);
  const activeItem =
    keyboardItems.find((item) => item.key === chosenKey) ??
    (query.trim() === "" ? undefined : keyboardItems[0]);
  const activeKey = activeItem?.key;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (activeKey === undefined) return;
    document
      .getElementById(openProjectItemId(activeKey))
      ?.scrollIntoView({ block: "nearest" });
  }, [activeKey]);

  const openSettings = (repository: RepositoryCatalogEntry) =>
    onOpenSettings(repository.id);
  const browse = (start: FolderStart = {}) => {
    if (available)
      setPicker({
        folder: recentPath === undefined ? undefined : parentFolder(recentPath),
        ...start,
      });
  };
  const remember = useCommand(RepositoryCatalogApi.remember, {
    answers: catalogWith,
  });
  const errorToast = useErrorToast();
  const openFolder = async ({ path, repositoryPath }: EnvironmentDirectory) => {
    if (repositoryPath === undefined) {
      browse({ entered: path });
      return;
    }
    if (remember.running) return;
    const result = await remember.run({ path: repositoryPath });
    if (result._tag === "Ok") {
      onRepositoryRemembered(result.value);
      return;
    }
    const problem = repositorySelectionError(result);
    if (problem === undefined) errorToast.failure("openRepository", result);
    else errorToast.show("openRepository", problem);
  };
  const setGroupCollapsed = (groupId: string, collapsed: boolean) =>
    setCollapsedGroupIds((current) => {
      const next = new Set(current);
      if (collapsed) next.add(groupId);
      else next.delete(groupId);
      return next;
    });
  const cloneActions = {
    activeKey,
    expandedKey,
    onActivate: setChosenKey,
    onExpand: (key: string | undefined) => {
      setExpandedKey(key);
      if (key === undefined) inputRef.current?.focus();
    },
    onCloned: onRepositoryRemembered,
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      if (activeItem === undefined) return;
      event.preventDefault();
      if ("repository" in activeItem) onOpenRepository(activeItem.repository);
      else if ("folder" in activeItem) void openFolder(activeItem.folder);
      else if (expandedKey !== activeItem.key) setExpandedKey(activeItem.key);
      else document.getElementById(cloneDestinationId(activeItem.key))?.focus();
      return;
    }

    const direction = keyboardDirection(event.key);
    if (direction === 0 || keyboardItems.length === 0) return;

    event.preventDefault();
    const activeIndex = keyboardItems.findIndex(
      (item) => item.key === activeKey,
    );
    const nextIndex =
      activeIndex < 0
        ? direction > 0
          ? 0
          : keyboardItems.length - 1
        : (activeIndex + direction + keyboardItems.length) %
          keyboardItems.length;
    setChosenKey(keyboardItems[nextIndex]?.key);
  };

  const handleQueryChange = (nextQuery: string) => {
    setCloning(false);
    setQuery(nextQuery);
    setChosenKey(undefined);
    if (expandedKey === pastedUrl?.key) setExpandedKey(undefined);
  };

  return (
    <main
      aria-label="Open project"
      className="h-full overflow-x-hidden overflow-y-auto bg-repository outline-none"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          onClose === undefined ||
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !(event.target instanceof Element) ||
          !event.currentTarget.contains(event.target)
        )
          return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="mx-auto w-[min(56rem,calc(100%-3rem))] pt-16 pb-20 max-[900px]:w-[calc(100%-2rem)] max-[650px]:pt-10">
        <OpenProjectToolbar
          activeDescendant={
            activeKey === undefined ? undefined : openProjectItemId(activeKey)
          }
          browseAvailable={available}
          inputRef={inputRef}
          onBrowse={() => browse()}
          onChange={handleQueryChange}
          onKeyDown={handleSearchKeyDown}
          placeholder={
            cloning ? "Paste a Git URL" : "Search, or paste a path or Git URL"
          }
          query={query}
        />
        {environmentStatus.detail === undefined ? null : (
          <p
            role="status"
            className={`mt-4 text-body ${environmentStatus.availability === "unavailable" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {environmentStatus.detail}
          </p>
        )}
        {firstRun ? (
          <FirstRun
            onBrowse={() => browse()}
            onClone={() => {
              setCloning(true);
              inputRef.current?.focus();
            }}
            onCreate={() => browse({ naming: true })}
          />
        ) : null}
        {projects.length > 0 ||
        pastedUrl !== undefined ||
        folder !== undefined ||
        hasCloneSources ? (
          <div
            aria-label="Repositories"
            className="mt-6 space-y-8"
            id="open-project-results"
            role="listbox"
          >
            {pastedUrl === undefined ? null : (
              <UrlGroup source={pastedUrl} {...cloneActions} />
            )}
            {folder === undefined ? null : (
              <FolderResult
                active={activeKey === folder.key}
                item={folder}
                onOpen={() => void openFolder(folder.folder)}
              />
            )}
            <ProjectList
              activeKey={activeKey}
              disabled={!available}
              hiddenCount={hiddenProjectCount}
              items={projects}
              onActivate={setChosenKey}
              onOpen={onOpenRepository}
              onOpenSettings={openSettings}
              onShowAll={() => {
                setShowAllProjects(true);
                inputRef.current?.focus();
              }}
            />
            {hasCloneSources ? (
              <section aria-labelledby="open-project-clone-heading">
                <OpenProjectSectionHeading id="open-project-clone-heading">
                  Clone
                </OpenProjectSectionHeading>
                <div className="space-y-[1.2rem]">
                  {groups.map((group) => (
                    <HostRepositoriesGroup
                      group={group}
                      key={group.id}
                      onOpenChange={(open) =>
                        setGroupCollapsed(group.id, !open)
                      }
                      open={!collapsedGroupIds.has(group.id)}
                      {...cloneActions}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : query.trim().length > 0 && !folderLoading ? (
          <EmptySearch message={folderError ?? "No repositories found"} />
        ) : null}
      </div>
      <RepositoryFolderPicker
        onOpenChange={(open) => {
          if (!open) setPicker(undefined);
        }}
        onRepositoryOpened={onRepositoryRemembered}
        open={picker !== undefined}
        start={picker ?? {}}
      />
    </main>
  );
}

function FirstRun({
  onBrowse,
  onClone,
  onCreate,
}: {
  readonly onBrowse: () => void;
  readonly onClone: () => void;
  readonly onCreate: () => void;
}) {
  const choices = [
    { label: "Open a folder", Icon: IconFolderOpen, onChoose: onBrowse },
    { label: "Clone from a URL", Icon: IconDownload, onChoose: onClone },
    { label: "Create a repository", Icon: IconFolderPlus, onChoose: onCreate },
  ];
  return (
    <div className="grid grid-cols-3 gap-3 py-12 max-[650px]:grid-cols-1 max-[650px]:py-6">
      {choices.map(({ label, Icon, onChoose }) => (
        <Button
          className="h-28 flex-col gap-3 text-body max-[650px]:h-14 max-[650px]:flex-row sm:h-28"
          key={label}
          onClick={onChoose}
          type="button"
          variant="outline"
        >
          <Icon
            aria-hidden="true"
            className="size-6 text-primary"
            stroke={1.5}
          />
          {label}
        </Button>
      ))}
    </div>
  );
}

function EmptySearch({ message }: { readonly message: string }) {
  return (
    <div className="flex min-h-42 flex-col items-center justify-center text-center">
      <IconSearch
        aria-hidden="true"
        className="mb-3 size-8 text-muted-foreground"
        stroke={1.25}
      />
      <strong className="text-body font-semibold">{message}</strong>
    </div>
  );
}

function keyboardDirection(key: string): -1 | 0 | 1 {
  if (key === "ArrowDown") return 1;
  if (key === "ArrowUp") return -1;
  return 0;
}
