import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import type { StillApplies } from "#web/features/notifications/notification-stack.tsx";
import {
  type ErrorAction,
  onceTrue,
  useStatusToast,
} from "#web/features/notifications/notifications.tsx";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";

interface Undoable<Item> {
  readonly item: Item;
  readonly title: string;
  readonly applies: StillApplies;
  readonly at: number;
}

export function undoStack<Item>(action: ErrorAction) {
  const clients = new WeakMap<QueryClient, Map<string, Undoable<Item>[]>>();
  const stackOf = (client: QueryClient, repositoryId: string) => {
    const repositories =
      clients.get(client) ?? new Map<string, Undoable<Item>[]>();
    clients.set(client, repositories);
    const stack = repositories.get(repositoryId) ?? [];
    repositories.set(repositoryId, stack);
    return stack;
  };
  return function useUndoStack(undo: (item: Item) => void) {
    const stack = stackOf(
      useQueryClient(),
      useRepositoryScope()?.repositoryId ?? "",
    );
    const statusToast = useStatusToast();
    const offer = () => {
      const latest = stack.at(-1);
      if (latest === undefined) return;
      statusToast.undoable(action, latest.title, {
        run: () => undo(latest.item),
        applies: latest.applies,
        outdated: () => settle(latest.item),
        inAnyWorktree: true,
        at: latest.at,
      });
    };
    const settle = (item: Item) => {
      const at = stack.findIndex((undoable) => undoable.item === item);
      if (at >= 0) stack.splice(at, 1);
      offer();
    };
    return {
      push: (item: Item, title: string, applies: StillApplies) => {
        stack.push({
          item,
          title,
          applies: onceTrue(applies),
          at: Date.now(),
        });
        offer();
      },
      offer,
      settle,
    };
  };
}
