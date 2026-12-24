import { Toast } from "@base-ui/react/toast";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type BranchPlace,
  type NoticeChoice,
  type NoticeData,
  NotificationStack,
  type NotifiedRepository,
} from "#web/features/notifications/notification-stack.tsx";
import {
  confirmsInPlace,
  noticeId,
  PersistentNotificationOutlet,
} from "#web/features/notifications/persistent-notification.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import {
  describeFailure,
  type FailureMessages,
  type RequestFailure,
  rejection,
  type TaggedFailure,
} from "#web/platform/query/request-failure.ts";

const errorTitles = {
  checkout: "Couldn't switch branches",
  createBranch: "Couldn't create the branch",
  createTag: "Couldn't create the tag",
  renameBranch: "Couldn't rename the branch",
  setUpstream: "Couldn't change the upstream",
  deleteBranch: "Couldn't delete the branch",
  settleBranches: "Couldn't update the settled branches",
  linkPullRequest: "Couldn't link the pull request",
  unlinkPullRequest: "Couldn't unlink the pull request",
  deleteTag: "Couldn't delete the tag",
  restoreBranch: "Couldn't restore the branch",
  pushTags: "Couldn't push tags",
  push: "Couldn't push",
  fetch: "Couldn't fetch",
  pull: "Couldn't pull",
  merge: "Couldn't merge",
  rebase: "Couldn't start the rebase",
  cherryPick: "Couldn't cherry-pick",
  reset: "Couldn't reset the branch",
  undoMove: "Couldn't undo",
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
  leaveAmend: "Couldn't turn off Amend",
  stash: "Couldn't stash the changes",
  applyStash: "Couldn't apply the stash",
  dropStash: "Couldn't drop the stash",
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

const visibleToasts = 3;

type Notice = {
  readonly type: "error" | "success" | "loading";
  readonly title: string;
  readonly description?: string | undefined;
  readonly percent?: number | undefined;
  readonly action?: {
    readonly label: string;
    readonly run: () => void;
    readonly onlyHere?: boolean;
  };
  readonly choices?: NoticeData["choices"];
  readonly place?: BranchPlace | undefined;
};

type ProgressOptions = {
  readonly cancel?: () => void;
  readonly percent?: number;
};

function useActionToasts() {
  const { add, close, update, toasts } = Toast.useToastManager<NoticeData>();
  const shown = useRef(toasts);
  useLayoutEffect(() => {
    shown.current = toasts;
  });
  const outlet = useContext(PersistentNotificationOutlet);
  const repositoryId = useRepositoryScope()?.repositoryId;
  const idFor = (action: ErrorAction) => noticeId(repositoryId, action);
  return {
    put: (action: ErrorAction, notice: Notice) => {
      const id = idFor(action);
      const button = notice.action;
      const previous = shown.current.find((toast) => toast.id === id);
      const percent =
        notice.type === "success" &&
        previous?.type === "loading" &&
        previous.data?.percent !== undefined
          ? 100
          : notice.percent;
      if (
        previous !== undefined &&
        previous.type !== "loading" &&
        previous.data?.choices === undefined
      )
        close(id);
      add({
        id,
        type: notice.type,
        timeout:
          notice.choices !== undefined ||
          (notice.type === "error" && button !== undefined)
            ? 0
            : undefined,
        title: notice.title,
        description: notice.description ?? "",
        actionProps:
          button === undefined
            ? {}
            : {
                children: button.label,
                onClick: () => {
                  close(id);
                  button.run();
                },
              },
        data: {
          repositoryId,
          ...(percent === undefined ? {} : { percent }),
          ...(notice.choices === undefined ? {} : { choices: notice.choices }),
          ...(confirmsInPlace(outlet, id) ? { inPlace: true } : {}),
          ...(notice.place === undefined ? {} : { place: notice.place }),
          ...(button?.onlyHere === true ? { onlyHere: true } : {}),
        },
      });
    },
    advance: (action: ErrorAction, percent: number) =>
      update(idFor(action), { data: { repositoryId, percent } }),
    close: (action: ErrorAction) => close(idFor(action)),
  };
}

export function useOffersThatStillApply(
  placeOf: ((branch: string) => BranchPlace) | undefined,
) {
  const { close, toasts, update } = Toast.useToastManager<NoticeData>();
  const repositoryId = useRepositoryScope()?.repositoryId;
  useEffect(() => {
    if (placeOf === undefined) return;
    for (const { id, data, transitionStatus } of toasts) {
      if (
        data?.place === undefined ||
        data.repositoryId !== repositoryId ||
        transitionStatus === "ending"
      )
        continue;
      if (placeOf(data.place.branch).at === data.place.at) continue;
      if (data.choices !== undefined) close(id);
      else
        update(id, {
          actionProps: {},
          timeout: undefined,
          data: { repositoryId },
        });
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
    place?: BranchPlace,
  ) =>
    toasts.put(action, {
      type: "error",
      title: errorTitles[action],
      description,
      place,
      ...(button === undefined ? {} : { action: button }),
    });
  return {
    show,
    failure: <Failure extends TaggedFailure>(
      action: ErrorAction,
      result: { readonly _tag: "Ok" } | RequestFailure<Failure>,
      messages?: FailureMessages<Failure>,
      undo?: () => void,
    ) => {
      if (result._tag === "Ok") return;
      if (result._tag === "Cancelled") {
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
            : { label: "Undo", run: undo },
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
      askToNotifyFromTheBackground();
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
      place?: BranchPlace,
    ) => toasts.put(action, { type: "error", title, choices, place }),
    close: toasts.close,
  };
}

function askToNotifyFromTheBackground() {
  if (
    typeof Notification !== "undefined" &&
    Notification.permission === "default"
  )
    void Notification.requestPermission();
}

export function NotificationsProvider({
  repositories,
  currentRepositoryId,
  openRepository,
  openGitSettings,
  children,
}: {
  readonly repositories: readonly NotifiedRepository[];
  readonly currentRepositoryId: string | undefined;
  readonly openRepository: (repositoryId: string) => void;
  readonly openGitSettings: (repositoryId?: string) => void;
  readonly children: ReactNode;
}) {
  const [outlet, setOutlet] = useState<HTMLDivElement | null>(null);
  return (
    <Toast.Provider timeout={8_000} limit={visibleToasts}>
      <OpenGitSettings.Provider value={openGitSettings}>
        <PersistentNotificationOutlet.Provider value={outlet}>
          {children}
          <NotificationStack
            currentRepositoryId={currentRepositoryId}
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
