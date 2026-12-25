import { Toast } from "@base-ui/react/toast";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import type {
  NoticeData,
  StillApplies,
} from "#web/features/notifications/notification-stack.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { createStore } from "#web/platform/store/store.ts";

export type Notice = {
  readonly type: "error" | "success" | "loading";
  readonly title: string;
  readonly description?: string | undefined;
  readonly percent?: number | undefined;
  readonly action?: {
    readonly label: string;
    readonly run: () => void;
    readonly onlyHere?: boolean;
    readonly worktreePath?: string | undefined;
  };
  readonly choices?: NoticeData["choices"];
  readonly applies?: StillApplies | undefined;
  readonly inAnyWorktree?: boolean | undefined;
  readonly brief?: string;
  readonly undo?: NoticeData["undo"];
  readonly outdated?: NoticeData["outdated"];
};

export type ProgressInPlace = {
  readonly percent?: number | undefined;
  readonly cancel?: (() => void) | undefined;
  readonly done?: string | undefined;
};

export type PlaceOfProgress = {
  readonly show: (progress: ProgressInPlace | undefined) => void;
  running: Notice | undefined;
};

export type UndoOffer = {
  readonly id: string;
  readonly title: string;
  readonly data: NoticeData;
};

export const UndoOffers = createContext(createStore<readonly UndoOffer[]>([]));

export const PlacesOfProgress = createContext(
  new Map<string, PlaceOfProgress>(),
);

const aboutTheApplication: ReadonlySet<string> = new Set([
  "clone",
  "closeProject",
]);

export function useActionToasts() {
  const { add, close, update, toasts } = Toast.useToastManager<NoticeData>();
  const shown = useRef(toasts);
  useLayoutEffect(() => {
    shown.current = toasts;
  });
  const places = useContext(PlacesOfProgress);
  const offers = useContext(UndoOffers);
  const withdraw = (id: string) =>
    offers.set(offers.getSnapshot().filter((offer) => offer.id !== id));
  const scope = useRepositoryScope();
  const repositoryId = scope?.repositoryId;
  const worktreePath = scope?.worktreePath;
  const idFor = (action: string) => `${repositoryId ?? ""}/${action}`;
  const placeKey = (action: string) =>
    JSON.stringify([repositoryId, worktreePath, action]);
  const addToast = (action: string, notice: Notice) => {
    const id = idFor(action);
    const button = notice.action;
    const actsIn = button?.worktreePath ?? worktreePath;
    const onlyHere =
      button?.onlyHere !== true && notice.choices === undefined
        ? undefined
        : button?.worktreePath === undefined
          ? "worktree"
          : "repository";
    const ofWorktree =
      notice.type !== "loading" &&
      !aboutTheApplication.has(action) &&
      notice.inAnyWorktree !== true &&
      (button ?? notice.choices ?? notice.applies) !== undefined;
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
    const data: NoticeData = {
      repositoryId: aboutTheApplication.has(action) ? undefined : repositoryId,
      ...(percent === undefined ? {} : { percent }),
      ...(notice.choices === undefined ? {} : { choices: notice.choices }),
      ...(notice.applies === undefined ? {} : { applies: notice.applies }),
      ...(notice.undo === undefined ? {} : { undo: notice.undo }),
      ...(notice.outdated === undefined ? {} : { outdated: notice.outdated }),
      ...(onlyHere === undefined ? {} : { onlyHere }),
      ...(ofWorktree && actsIn !== undefined ? { worktreePath: actsIn } : {}),
    };
    withdraw(id);
    if (notice.undo !== undefined)
      offers.set([...offers.getSnapshot(), { id, title: notice.title, data }]);
    add({
      id,
      type: notice.type,
      timeout:
        notice.type === "error" || notice.applies !== undefined ? 0 : undefined,
      title: notice.title,
      description: notice.description ?? "",
      actionProps:
        button === undefined
          ? {}
          : {
              children: button.label,
              onClick: () => {
                close(id);
                withdraw(id);
                button.run();
              },
            },
      data,
    });
  };
  const showInPlace = (place: PlaceOfProgress, notice: Notice) => {
    if (notice.type === "loading") {
      place.running = notice;
      place.show({ percent: notice.percent, cancel: notice.action?.run });
      return true;
    }
    place.running = undefined;
    const brief = document.hasFocus() ? notice.brief : undefined;
    place.show(brief === undefined ? undefined : { done: brief });
    return brief !== undefined;
  };
  return {
    put: (action: string, notice: Notice) => {
      const place = places.get(placeKey(action));
      if (place !== undefined && showInPlace(place, notice))
        close(idFor(action));
      else addToast(action, notice);
    },
    advance: (action: string, percent: number) => {
      const place = places.get(placeKey(action));
      if (place?.running === undefined)
        update(idFor(action), { data: { repositoryId, percent } });
      else showInPlace(place, { ...place.running, percent });
    },
    close: (action: string) => {
      const place = places.get(placeKey(action));
      if (place?.running !== undefined) {
        place.running = undefined;
        place.show(undefined);
      }
      close(idFor(action));
      withdraw(idFor(action));
    },
    placeKey,
    takeProgress: (
      key: string,
      action: string,
      show: PlaceOfProgress["show"],
    ) => {
      const place: PlaceOfProgress = { show, running: undefined };
      places.set(key, place);
      const earlier = shown.current.find(({ id }) => id === idFor(action));
      if (earlier?.type === "loading") close(earlier.id);
      return () => {
        if (places.get(key) === place) places.delete(key);
        if (place.running !== undefined) addToast(action, place.running);
      };
    },
  };
}

export function useProgressInPlace(
  action: string,
  show: (progress: ProgressInPlace | undefined) => void,
) {
  const { placeKey, takeProgress } = useActionToasts();
  const take = useEffectEvent((key: string) => takeProgress(key, action, show));
  const key = placeKey(action);
  useEffect(() => take(key), [key]);
}
