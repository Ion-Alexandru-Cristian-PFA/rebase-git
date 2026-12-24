import { Toast } from "@base-ui/react/toast";
import { IconChevronDown, IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import type { RepositoryStash } from "#contracts/repository-stashes/repository-stashes.contract.ts";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import {
  NoticeCard,
  NoticeIcon,
} from "#web/features/notifications/notice-card.tsx";
import { worktreeName } from "#web/features/worktrees/worktree-draft.ts";

export type NoticeChoice = {
  readonly label: string;
  readonly run: () => void;
};

export type OfferSituation = {
  readonly refs: RepositoryRefs;
  readonly worktreePath: string | undefined;
  readonly stashes: readonly RepositoryStash[] | undefined;
};

export type StillApplies = (situation: OfferSituation) => boolean;

export type NoticeData = {
  readonly repositoryId: string | undefined;
  readonly worktreePath?: string;
  readonly percent?: number;
  readonly choices?: readonly [NoticeChoice, ...NoticeChoice[]];
  readonly applies?: StillApplies;
  readonly onlyHere?: "repository" | "worktree";
};

export type OpenNotified = (
  repositoryId: string,
  worktreePath?: string,
) => void;

export type NotifiedRepository = {
  readonly id: string;
  readonly name: string;
};

type NotifiedElsewhere = {
  readonly name: string;
  readonly open: () => void;
};

type NoticeObject = Toast.Root.ToastObject<NoticeData>;

const shownNotices = 3;

const noticeClass = [
  "pointer-events-auto select-none elevation-menu outline-none",
  "[transform:translateX(var(--toast-swipe-movement-x))]",
  "data-starting-style:[transform:translateX(calc(100%+1rem))]",
  "data-ending-style:opacity-0 data-ending-style:[transform:translateX(calc(var(--toast-swipe-movement-x)+100%+1rem))]",
  "[transition:transform_0.4s_cubic-bezier(0.22,1,0.36,1),opacity_0.4s] motion-reduce:[transition:opacity_0.2s]",
].join(" ");

export function NotificationStack({
  repositories,
  currentRepositoryId,
  currentWorktreePath,
  openRepository,
  persistentOutlet,
}: {
  readonly repositories: readonly NotifiedRepository[];
  readonly currentRepositoryId: string | undefined;
  readonly currentWorktreePath: string | undefined;
  readonly openRepository: OpenNotified;
  readonly persistentOutlet: (element: HTMLDivElement | null) => void;
}) {
  const { close, toasts } = Toast.useToastManager<NoticeData>();
  const repositoryOf = (toast: NoticeObject) =>
    repositories.find(({ id }) => id === toast.data?.repositoryId);
  const elsewhere = (toast: NoticeObject): NotifiedElsewhere | undefined => {
    const repository = repositoryOf(toast);
    const worktreePath = toast.data?.worktreePath;
    if (repository === undefined) return undefined;
    const open = () => openRepository(repository.id, worktreePath);
    if (repository.id !== currentRepositoryId)
      return { name: repository.name, open };
    return worktreePath === undefined ||
      currentWorktreePath === undefined ||
      worktreePath === currentWorktreePath
      ? undefined
      : { name: worktreeName(worktreePath), open };
  };
  useBackgroundNotifications(toasts, repositoryOf, openRepository);
  useOffersOfClosedRepositories(toasts, repositories, close);
  return (
    <Toast.Portal>
      <div
        ref={persistentOutlet}
        className="pointer-events-none fixed top-14 right-4 z-100 flex w-[calc(100%-2rem)] max-w-90 flex-col gap-2 empty:hidden"
      />
      <Toast.Viewport className="notices-above-inputs pointer-events-none fixed right-4 z-100 flex w-[calc(100%-2rem)] max-w-90 flex-col-reverse gap-2 outline-none">
        {byImportance(toasts).map(({ toast, waiting }) => {
          const place = elsewhere(toast);
          return (
            <Notice
              key={toast.id}
              toast={toast}
              waiting={waiting}
              elsewhere={place}
              offers={
                toast.data?.onlyHere === undefined ||
                (toast.data.repositoryId === currentRepositoryId &&
                  (toast.data.onlyHere === "repository" || place === undefined))
              }
            />
          );
        })}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

function byImportance(toasts: readonly NoticeObject[]) {
  const sorted = toasts.toSorted(
    (left, right) => importance(left) - importance(right),
  );
  const open = sorted.filter(
    ({ transitionStatus }) => transitionStatus !== "ending",
  );
  const waiting = new Set(open.slice(shownNotices));
  return sorted.map((toast) => ({ toast, waiting: waiting.has(toast) }));
}

function importance({ type, data }: NoticeObject) {
  if (type === "error") return 0;
  if (type === "loading") return 1;
  return data?.applies === undefined ? 3 : 2;
}

function Notice({
  toast,
  waiting,
  elsewhere,
  offers,
}: {
  readonly toast: NoticeObject;
  readonly waiting: boolean;
  readonly elsewhere: NotifiedElsewhere | undefined;
  readonly offers: boolean;
}) {
  const { notice, filled } = usePacedNotice(toast);
  return (
    <Toast.Root
      toast={toast}
      swipeDirection="right"
      className={noticeClass}
      hidden={waiting}
    >
      <Toast.Content className="overflow-hidden px-3 py-2.5">
        <NoticeCard
          icon={
            <NoticeIcon
              type={notice.type}
              percent={filled === undefined ? notice.data?.percent : 100}
              label={String(notice.title)}
              onFilled={filled}
            />
          }
          heading={
            <div className="flex items-baseline gap-1.5 text-control">
              <Toast.Title className="min-w-0 cap-centered font-medium wrap-anywhere">
                {notice.title}
              </Toast.Title>
              {elsewhere === undefined ? null : (
                <>
                  <span
                    aria-hidden="true"
                    className="cap-centered text-muted-foreground"
                  >
                    ·
                  </span>
                  <span className="max-w-[40%] shrink-0 cap-centered truncate text-muted-foreground">
                    {elsewhere.name}
                  </span>
                </>
              )}
            </div>
          }
          body={
            <Toast.Description className="mt-1 max-h-[min(240px,25vh)] overflow-y-auto whitespace-pre-line wrap-anywhere text-body text-muted-foreground">
              {notice.description}
            </Toast.Description>
          }
          dismiss={
            notice.type === "loading" ? null : (
              <Toast.Close
                aria-hidden={false}
                aria-label="Dismiss notification"
                render={
                  <Button
                    className="-my-1 sm:-my-0.5"
                    size="icon-xs"
                    variant="ghost"
                  />
                }
              >
                <IconX aria-hidden="true" />
              </Toast.Close>
            )
          }
          actions={
            notice.actionProps?.children === undefined &&
            notice.data?.choices === undefined &&
            elsewhere === undefined ? undefined : (
              <>
                {elsewhere === undefined ? null : (
                  <Button
                    aria-label={`Open ${elsewhere.name}`}
                    onClick={elsewhere.open}
                    size="xs"
                    variant="ghost"
                  >
                    Open
                  </Button>
                )}
                {!offers ? null : notice.data?.choices !== undefined ? (
                  <SplitChoice choices={notice.data.choices} />
                ) : notice.actionProps?.children === undefined ? null : (
                  <Button size="xs" variant="outline" {...notice.actionProps} />
                )}
              </>
            )
          }
        />
      </Toast.Content>
    </Toast.Root>
  );
}

function usePacedNotice(toast: NoticeObject) {
  const [shown, setShown] = useState(toast);
  const holding = shown !== toast && finishesRing(shown, toast);
  if (!holding && shown !== toast) setShown(toast);
  const filled = () => setShown(toast);
  return holding
    ? { notice: shown, filled }
    : { notice: toast, filled: undefined };
}

function finishesRing(shown: NoticeObject, next: NoticeObject) {
  return (
    shown.type === "loading" &&
    shown.data?.percent !== undefined &&
    next.data?.percent !== undefined &&
    (shown.title !== next.title || shown.type !== next.type)
  );
}

function SplitChoice({
  choices,
}: {
  readonly choices: readonly [NoticeChoice, ...NoticeChoice[]];
}) {
  const [primary] = choices;
  if (choices.length === 1)
    return (
      <Button onClick={primary.run} size="xs" variant="outline">
        {primary.label}
      </Button>
    );
  return (
    <div className="flex">
      <Button
        className="rounded-r-none"
        onClick={primary.run}
        size="xs"
        variant="outline"
      >
        {primary.label}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="More choices"
          render={
            <Button
              className="rounded-l-none border-l-0 px-1"
              size="xs"
              variant="outline"
            />
          }
        >
          <IconChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="w-auto min-w-28"
          data-base-ui-swipe-ignore
        >
          {choices.map((choice) => (
            <DropdownMenuItem key={choice.label} onClick={choice.run}>
              {choice.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function useOffersOfClosedRepositories(
  toasts: readonly NoticeObject[],
  repositories: readonly NotifiedRepository[],
  close: (id: string) => void,
) {
  const opened = useRef(new Set<string>());
  useEffect(() => {
    const open = new Set(repositories.map(({ id }) => id));
    for (const id of open) opened.current.add(id);
    for (const { id, data, actionProps, transitionStatus } of toasts) {
      const repositoryId = data?.repositoryId;
      if (
        repositoryId !== undefined &&
        opened.current.has(repositoryId) &&
        !open.has(repositoryId) &&
        transitionStatus !== "ending" &&
        (actionProps?.children ?? data?.choices) !== undefined
      )
        close(id);
    }
  });
}

function useBackgroundNotifications(
  toasts: readonly NoticeObject[],
  repositoryOf: (toast: NoticeObject) => NotifiedRepository | undefined,
  openRepository: OpenNotified,
) {
  const announced = useRef(new Map<string, number>());
  useEffect(() => {
    const versions = new Map<string, number>();
    for (const toast of toasts) {
      const version = toast.updateKey ?? 0;
      versions.set(toast.id, version);
      if (announced.current.get(toast.id) === version) continue;
      if (toast.type === "loading" || !canNotifyFromTheBackground()) continue;
      const repository = repositoryOf(toast);
      const notification = new Notification(String(toast.title), {
        body: [repository?.name, firstLine(toast.description)]
          .filter((line) => typeof line === "string" && line !== "")
          .join("\n"),
        tag: toast.id,
      });
      notification.onclick = () => {
        notification.close();
        window.focus();
        if (repository !== undefined)
          openRepository(repository.id, toast.data?.worktreePath);
      };
    }
    announced.current = versions;
  }, [toasts, repositoryOf, openRepository]);
}

function canNotifyFromTheBackground() {
  return (
    !document.hasFocus() &&
    typeof Notification !== "undefined" &&
    Notification.permission === "granted"
  );
}

function firstLine(text: unknown) {
  return typeof text === "string" ? text.split("\n", 1)[0] : undefined;
}
