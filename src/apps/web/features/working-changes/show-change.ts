import type { RepositoryChanges } from "#contracts/repository-changes/repository-changes.contract.ts";
import type { Action } from "#web/components/ui/action-menu.tsx";
import {
  usePanelFeature,
  useShowPanel,
} from "#web/features/workspace-panel/api.ts";
import type { ShownFile } from "#web/features/workspace-panel/workspace-panel-session.ts";
import { listenerBus } from "#web/lib/listener-bus.ts";

export interface ShowChangeInput {
  readonly _tag: "ShowChange";
  readonly path: string;
}

export function isShowChangeInput(input: unknown): input is ShowChangeInput {
  return (
    typeof input === "object" &&
    input !== null &&
    "_tag" in input &&
    input._tag === "ShowChange" &&
    "path" in input &&
    typeof input.path === "string" &&
    input.path !== ""
  );
}

export function changeStatuses(
  changes: RepositoryChanges | undefined,
  path: string,
) {
  return [...(changes?.unstaged ?? []), ...(changes?.staged ?? [])]
    .filter((file) => file.path === path)
    .map((file) => file.status);
}

export function committedFile(
  changes: RepositoryChanges | undefined,
  path: string,
): ShownFile | undefined {
  const statuses = changeStatuses(changes, path);
  return statuses.includes("?") || statuses.includes("A")
    ? undefined
    : { path, revision: null, deleted: statuses.includes("D") };
}

export function useShowChangeAction() {
  const dispatch = usePanelFeature()?.dispatch;
  return (path: string): Action => ({
    id: "showChanges",
    label: "Show changes",
    enabled: dispatch !== undefined,
    run: () => {
      dispatch?.({
        type: "open",
        kind: "changes",
        input: { _tag: "ShowChange", path },
      });
    },
  });
}

export function useOpenChanges() {
  const show = useShowPanel();
  return (worktreePath?: string) => ({
    label: "Open changes",
    onlyHere: true,
    worktreePath,
    run: () => show({ type: "open", kind: "changes" }, worktreePath),
  });
}

export const changedFilesWanted = listenerBus<void>();

export const currentFileWanted = listenerBus<void>();
