import { Toast } from "@base-ui/react/toast";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  type Notice,
  type PlaceOfProgress,
  PlacesOfProgress,
  type UndoOffer,
  UndoOffers,
  useActionToasts,
} from "#web/features/notifications/action-toasts.ts";
import {
  type NoticeChoice,
  type NoticeData,
  NotificationStack,
  type NotifiedRepository,
  type OfferSituation,
  type OpenNotified,
  type StillApplies,
} from "#web/features/notifications/notification-stack.tsx";
import { PersistentNotificationOutlet } from "#web/features/notifications/persistent-notification.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  type FailureMessages,
  type RequestFailure,
  rejection,
  type TaggedFailure,
} from "#web/platform/query/request-failure.ts";
import { createStore } from "#web/platform/store/store.ts";

const errorTitles = {
  checkout: "Couldn't switch branches",
  createBranch: "Couldn't create the branch",
  createTag: "Couldn't create the tag",
  renameBranch: "Couldn't rename the branch",
  setUpstream: "Couldn't change the upstream",
  deleteBranch: "Couldn't delete the branch",
  settleBranches: "Couldn't update the settled branches",
  groupBranches: "Couldn't move the branch",
  orderGroups: "Couldn't move the group",
  linkPullRequest: "Couldn't link the pull request",
  unlinkPullRequest: "Couldn't unlink the pull request",
  deleteTag: "Couldn't delete the tag",
  restoreBranch: "Couldn't restore the branch",
  branchTaken: "Couldn't restore the branch",
  pushTags: "Couldn't push tags",
  push: "Couldn't push",
  fetch: "Couldn't fetch",
  pull: "Couldn't pull",
  merge: "Couldn't merge",
  rebase: "Couldn't start the rebase",
  cherryPick: "Couldn't cherry-pick",
  reset: "Couldn't reset the branch",
  undoMove: "Couldn't undo",
  undoCommit: "Couldn't undo the commit",
  keptChanges: "Couldn't bring your changes back",
  revert: "Couldn't revert the commit",
  restore: "Couldn't restore the files",
  undoRestore: "Couldn't undo the restore",
  copySha: "Couldn't copy the commit SHA",
  copySubject: "Couldn't copy the commit subject",
  copyPath: "Couldn't copy the path",
  copy: "Couldn't copy to the clipboard",
  showInGraph: "Couldn't show the commit in the graph",
  compare: "Couldn't compare the commits",
  openSearchResult: "Couldn't open the search result",
  stage: "Couldn't stage the changes",
  unstage: "Couldn't unstage the changes",
  discard: "Couldn't discard the changes",
  undoDiscard: "Couldn't undo the discard",
  ignore: "Couldn't ignore the files",
  commit: "Couldn't commit",
  pasteMessage: "Couldn't paste the text",
  leaveAmend: "Couldn't turn off Amend",
  stash: "Couldn't stash the changes",
  applyStash: "Couldn't apply the stash",
  dropStash: "Couldn't drop the stash",
  restoreStash: "Couldn't restore the stash",
  createWorktree: "Couldn't create the worktree",
  removeWorktree: "Couldn't remove the worktree",
  unlockWorktree: "Couldn't unlock the worktree",
  resolveConflict: "Couldn't resolve the conflict",
  restoreConflict: "Couldn't restore the conflict",
  continue: "Couldn't continue the operation",
  skip: "Couldn't skip the commit",
  abort: "Couldn't abort the operation",
  openRepository: "Couldn't open the project",
  closeProject: "Couldn't close the project",
  clone: "Couldn't clone the repository",
  revealRepository: "Couldn't reveal the project",
  showInFolder: "Couldn't show the file in its folder",
  removeRepository: "Couldn't remove the project",
  saveHistoryOrder: "Couldn't save the history order",
  saveFetchSettings: "Couldn't save automatic fetch",
  saveBranchSettings: "Couldn't save the branch settings",
  savePullStrategy: "Couldn't save the pull setting",
  saveFetchPrune: "Couldn't save the setting for deleted branches",
  saveIdentity: "Couldn't save the name and email",
  saveWorktreeFolder: "Couldn't save the worktree folder",
  saveSigning: "Couldn't save the signing setting",
  saveCloneFolder: "Couldn't save the clone folder",
  saveDiffSettings: "Couldn't save the diff settings",
  downloadHistory: "Couldn't download the history again",
  refreshRepository: "Couldn't refresh the project",
  clearHistory: "Couldn't clear the downloaded history",
  clearAllHistory: "Couldn't clear the downloaded history",
  checkUpdates: "Couldn't check for updates",
  installUpdate: "Couldn't install the update",
  installGit: "Couldn't install Git",
  updateGit: "Couldn't update Git",
  saveUpdateSettings: "Couldn't save the update settings",
  saveSourceControl: "Couldn't save the source control settings",
  openTerminal: "Couldn't open a terminal",
  closeTerminal: "Couldn't close the terminal",
  trackLargeFiles: "Couldn't change Git LFS tracking",
  downloadLargeFiles: "Couldn't pull the large files",
  lockFile: "Couldn't change the file lock",
  stopProcess: "Couldn't stop the process",
  watchRepository: "Couldn't watch the project again",
} as const;

export type ErrorAction = keyof typeof errorTitles;

export type ErrorToast = ReturnType<typeof useErrorToast>;

export type LastingUndo = {
  readonly run: () => void;
  readonly applies: StillApplies;
  readonly inAnyWorktree?: boolean;
  readonly outdated?: () => void;
  readonly label?: string;
  readonly at?: number;
};

type ProgressOptions = {
  readonly cancel?: () => void;
  readonly percent?: number;
};

export function onceTrue(applies: StillApplies): StillApplies {
  let seen = false;
  return (situation) => {
    const now = applies(situation);
    seen ||= now;
    return now || !seen;
  };
}

export function useOffersThatStillApply(situation: OfferSituation | undefined) {
  const { close, toasts, update } = Toast.useToastManager<NoticeData>();
  const offers = useContext(UndoOffers);
  const repositoryId = useRepositoryScope()?.repositoryId;
  useEffect(() => {
    if (situation === undefined) return;
    const standing = offers.getSnapshot();
    const outdated = standing.filter(
      ({ data }) =>
        data.repositoryId === repositoryId &&
        data.applies?.(situation) === false,
    );
    if (outdated.length > 0) {
      offers.set(standing.filter((offer) => !outdated.includes(offer)));
      for (const { id, data } of outdated) {
        close(id);
        data.outdated?.();
      }
    }
    for (const { id, data, transitionStatus, type } of toasts) {
      if (
        data?.applies === undefined ||
        outdated.some((offer) => offer.id === id) ||
        data.repositoryId !== repositoryId ||
        transitionStatus === "ending" ||
        data.applies(situation)
      )
        continue;
      if (type !== "error" || data.choices !== undefined) {
        close(id);
        data.outdated?.();
      } else update(id, { actionProps: {}, data: { repositoryId } });
    }
  });
}

const OpenGitSettings = createContext<(repositoryId?: string) => void>(
  () => {},
);

export function useErrorToast() {
  const toasts = useActionToasts();
  const openGitSettings = useContext(OpenGitSettings);
  const repositoryId = useRepositoryScope()?.repositoryId;
  const show = (
    action: ErrorAction,
    description?: string,
    button?: Notice["action"],
    applies?: StillApplies,
    inAnyWorktree?: boolean,
  ) =>
    toasts.put(action, {
      type: "error",
      title: errorTitles[action],
      description,
      applies,
      inAnyWorktree,
      ...(button === undefined ? {} : { action: button }),
    });
  return {
    show,
    failure: <Failure extends TaggedFailure>(
      action: ErrorAction,
      result: { readonly _tag: "Ok" } | RequestFailure<Failure>,
      messages?: FailureMessages<Failure>,
      undo?: LastingUndo,
    ) => {
      if (result._tag === "Ok" || result._tag === "Cancelled") {
        toasts.close(action);
        return;
      }
      show(
        action,
        describeFailure(result, messages),
        fixedInSettings(result)
          ? {
              label: "Open settings",
              run: () =>
                openGitSettings(
                  rejectionReason(result) === "IdentityBlank"
                    ? repositoryId
                    : undefined,
                ),
            }
          : undo === undefined
            ? undefined
            : { label: undo.label ?? "Undo", run: undo.run },
        undo && onceTrue(undo.applies),
        undo?.inAnyWorktree,
      );
    },
  };
}

export type StatusToast = ReturnType<typeof useStatusToast>;

export function useStatusToast() {
  const toasts = useActionToasts();
  return {
    progress: (
      action: ErrorAction,
      title: string,
      { cancel, percent }: ProgressOptions = {},
    ) => {
      toasts.put(action, {
        type: "loading",
        title,
        percent,
        ...(cancel === undefined
          ? {}
          : { action: { label: "Cancel", run: cancel } }),
      });
    },
    advance: toasts.advance,
    success: (
      action: ErrorAction,
      title: string,
      run?: () => void,
      label = "Undo",
    ) =>
      toasts.put(action, {
        type: "success",
        title,
        ...(run === undefined ? {} : { action: { label, run } }),
      }),
    undoable: (
      action: ErrorAction,
      title: string,
      {
        run,
        applies,
        inAnyWorktree,
        label = "Undo",
        at = Date.now(),
        outdated,
      }: LastingUndo,
    ) =>
      toasts.put(action, {
        type: "success",
        title,
        applies: outdated === undefined ? onceTrue(applies) : applies,
        inAnyWorktree,
        undo: { at, key: label === "Undo" ? run : undefined },
        outdated,
        action: { label, run },
      }),
    done: (action: ErrorAction, title: string, brief: string) =>
      toasts.put(action, { type: "success", title, brief }),
    warning: (
      action: ErrorAction,
      title: string,
      description?: string,
      button?: Notice["action"],
    ) =>
      toasts.put(action, {
        type: "error",
        title,
        description,
        ...(button === undefined ? {} : { action: button }),
      }),
    choose: (
      action: ErrorAction,
      title: string,
      choices: readonly [NoticeChoice, ...NoticeChoice[]],
      applies?: StillApplies,
      description?: string,
    ) =>
      toasts.put(action, {
        type: "error",
        title,
        description,
        choices,
        applies,
      }),
    close: toasts.close,
  };
}

export function NotificationsProvider({
  repositories,
  currentRepositoryId,
  currentWorktreePath,
  openRepository,
  openGitSettings,
  children,
}: {
  readonly repositories: readonly NotifiedRepository[];
  readonly currentRepositoryId: string | undefined;
  readonly currentWorktreePath: string | undefined;
  readonly openRepository: OpenNotified;
  readonly openGitSettings: (repositoryId?: string) => void;
  readonly children: ReactNode;
}) {
  const [outlet, setOutlet] = useState<HTMLDivElement | null>(null);
  const [places] = useState(() => new Map<string, PlaceOfProgress>());
  const [offers] = useState(() => createStore<readonly UndoOffer[]>([]));
  return (
    <Toast.Provider timeout={8_000} limit={Number.POSITIVE_INFINITY}>
      <OpenGitSettings.Provider value={openGitSettings}>
        <PersistentNotificationOutlet.Provider value={outlet}>
          <PlacesOfProgress.Provider value={places}>
            <UndoOffers.Provider value={offers}>{children}</UndoOffers.Provider>
          </PlacesOfProgress.Provider>
          <NotificationStack
            currentRepositoryId={currentRepositoryId}
            undoOffers={offers}
            currentWorktreePath={currentWorktreePath}
            openRepository={openRepository}
            persistentOutlet={setOutlet}
            repositories={repositories}
          />
        </PersistentNotificationOutlet.Provider>
      </OpenGitSettings.Provider>
    </Toast.Provider>
  );
}

const reasonsFixedInSettings = new Set<unknown>([
  "IdentityMissing",
  "IdentityBlank",
  "SigningUnavailable",
]);

function fixedInSettings(result: RequestFailure<TaggedFailure>) {
  return reasonsFixedInSettings.has(rejectionReason(result));
}

function rejectionReason(result: RequestFailure<TaggedFailure>) {
  const failure = rejection(result);
  return failure?._tag === "RepositoryRejected" && "reason" in failure
    ? failure.reason
    : undefined;
}
