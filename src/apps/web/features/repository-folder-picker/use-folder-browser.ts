import { useState } from "react";
import {
  EnvironmentFilesystemApi,
  type ListEnvironmentDirectory,
} from "#contracts/environment-filesystem/environment-filesystem.contract.ts";
import {
  type RememberedRepository,
  RepositoryCatalogApi,
} from "#contracts/repository-catalog/repository-catalog.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { notCreatedMessage } from "#web/features/repository-catalog/repository-not-created.ts";
import { catalogWith } from "#web/features/repository-catalog/use-repository-catalog.ts";
import {
  childPath,
  directoryListingError,
  filterDirectoryEntries,
  isBareRepository,
  repositorySelectionError,
  searchesHidden,
} from "#web/features/repository-folder-picker/repository-folder-picker-state.ts";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useCommand } from "#web/platform/query/use-command.ts";

export type FolderPickerPurpose =
  | {
      readonly _tag: "Open";
      readonly onRepositoryOpened: (repository: RememberedRepository) => void;
    }
  | {
      readonly _tag: "Choose";
      readonly onChosen: (path: string) => void;
    };

export interface FolderStart {
  readonly folder?: string | undefined;
  readonly entered?: string;
  readonly naming?: boolean;
}

export type FolderAction =
  | "Open"
  | "Enter"
  | "Initialize"
  | "Create"
  | "Choose";

type FolderSelection =
  | { readonly _tag: "Current" }
  | { readonly _tag: "Folder"; readonly path: string }
  | { readonly _tag: "Initialize"; readonly path: string }
  | { readonly _tag: "NewFolder"; readonly name: string };

const currentFolder: FolderSelection = { _tag: "Current" };

export function useFolderBrowser(
  environment: { readonly available: boolean; readonly status: string },
  purpose: FolderPickerPurpose,
  start: FolderStart,
) {
  const [entered, setEntered] = useState(start.entered);
  const [startFolder] = useState(start.folder);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<FolderSelection>(
    start.naming ? { _tag: "NewFolder", name: "" } : currentFolder,
  );
  const [branch, setBranch] = useState<string>();
  const location: ListEnvironmentDirectory =
    entered !== undefined
      ? { path: entered }
      : startFolder === undefined
        ? {}
        : { path: startFolder, nearest: true };
  const listing = useDirectoryListing(location, environment.available);
  const hidden = useDirectoryListing(
    { ...location, includeHidden: true },
    environment.available && searchesHidden(query),
  );
  const defaults = useEnvironmentQuery(
    RepositoryCatalogApi.defaults,
    undefined,
    {
      enabled: purpose._tag === "Open",
      changes: "none",
    },
  );
  const remember = useCommand(RepositoryCatalogApi.remember, {
    answers: catalogWith,
  });
  const initialize = useCommand(RepositoryCatalogApi.initialize, {
    answers: catalogWith,
  });
  const errorToast = useErrorToast();
  const directory = listing.isError
    ? undefined
    : searchesHidden(query)
      ? (hidden.data ?? listing.data)
      : listing.data;
  const selectedPath =
    directory === undefined
      ? undefined
      : selection._tag === "Folder" || selection._tag === "Initialize"
        ? selection.path
        : selection._tag === "Current" &&
            (purpose._tag === "Choose" ||
              directory.repositoryPath !== undefined)
          ? directory.path
          : selection._tag === "NewFolder" && selection.name.trim() !== ""
            ? childPath(directory.path, selection.name.trim())
            : undefined;
  const selectedEntry =
    selection._tag === "Folder"
      ? directory?.entries.find((entry) => entry.path === selection.path)
      : undefined;
  const action: FolderAction =
    purpose._tag === "Choose"
      ? "Choose"
      : selection._tag === "NewFolder"
        ? "Create"
        : selection._tag === "Initialize"
          ? "Initialize"
          : selectedEntry?.kind === "Folder" &&
              directory?.repositoryPath === undefined
            ? "Enter"
            : "Open";
  const initializes = action === "Create" || action === "Initialize";
  const bare = purpose._tag === "Open" && isBareRepository(selectedEntry);
  const targetPath =
    selectedPath === undefined || bare
      ? undefined
      : action === "Open" && selectedEntry?.kind !== "Repository"
        ? directory?.repositoryPath
        : selectedPath;
  const initialBranch = branch ?? defaults.data?.initialBranch ?? "main";

  const reset = () => {
    remember.reset();
    initialize.reset();
  };
  const navigate = (path: string) => {
    reset();
    setQuery("");
    setEntered(path);
    setSelection(currentFolder);
  };

  const select = (path: string) => {
    reset();
    setSelection({ _tag: "Folder", path });
  };
  const open = async (path: string) => {
    if (purpose._tag !== "Open" || remember.running || initialize.running)
      return;
    const result = await remember.run({ path });
    if (result._tag === "Ok") purpose.onRepositoryOpened(result.value);
    else if (repositorySelectionError(result) === undefined)
      errorToast.failure("openRepository", result);
  };

  const run = async () => {
    if (targetPath === undefined || remember.running || initialize.running)
      return;
    if (purpose._tag === "Choose") {
      purpose.onChosen(targetPath);
      return;
    }
    if (action === "Enter") {
      navigate(targetPath);
      return;
    }
    if (initializes) {
      if (initialBranch.trim() === "") return;
      const result = await initialize.run({
        path: targetPath,
        branch: initialBranch.trim(),
      });
      if (result._tag === "Ok") purpose.onRepositoryOpened(result.value);
      else if (notCreatedMessage(result) === undefined)
        errorToast.failure("openRepository", result);
      return;
    }
    await open(targetPath);
  };

  return {
    action,
    initializes,
    branch: initialBranch,
    directory,
    entries: filterDirectoryEntries(directory?.entries ?? [], query),
    query,
    newFolder: selection._tag === "NewFolder" ? selection.name : undefined,
    selectedPath,
    targetPath,
    loading: environment.available && listing.isLoading,
    running: remember.running || initialize.running,
    directoryError: !environment.available
      ? environment.status
      : listing.isError
        ? directoryListingError(listing.error)
        : undefined,
    selectionError: bare
      ? "This is a bare repository. It has no files to open."
      : remember.failure !== undefined
        ? repositorySelectionError(remember.failure)
        : initialize.failure !== undefined
          ? notCreatedMessage(initialize.failure)
          : undefined,
    navigate,
    filter: (value: string) => {
      setQuery(value);
      if (
        selectedEntry !== undefined &&
        filterDirectoryEntries([selectedEntry], value).length === 0
      ) {
        reset();
        setSelection(currentFolder);
      }
    },
    select,
    open: (path: string) => {
      select(path);
      void open(path);
    },
    initializing: selection._tag === "Initialize",
    startInitializing: () => {
      const path = selectedPath ?? directory?.path;
      if (path === undefined) return;
      reset();
      setSelection({ _tag: "Initialize", path });
    },
    nameNewFolder: (name: string) => {
      reset();
      setSelection({ _tag: "NewFolder", name });
    },
    cancelNewFolder: () => {
      reset();
      setSelection(currentFolder);
    },
    setBranch: (name: string) => {
      reset();
      setBranch(name);
    },
    run,
  };
}

function useDirectoryListing(
  location: ListEnvironmentDirectory,
  enabled: boolean,
) {
  return useEnvironmentQuery(EnvironmentFilesystemApi.listDirectory, location, {
    enabled,
    changes: "none",
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}
