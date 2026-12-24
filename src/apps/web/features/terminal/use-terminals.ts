import { useCallback, useEffect, useState } from "react";
import {
  type Terminal,
  TerminalsApi,
} from "#contracts/terminal/terminal.contract.ts";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import {
  type RepositoryScope,
  useWorktreeState,
} from "#web/platform/query/repository-scope.tsx";
import { rejection } from "#web/platform/query/request-failure.ts";
import { useCommand } from "#web/platform/query/use-command.ts";
import { useStoredStore } from "#web/platform/store/stored-store.ts";
import { useStore } from "#web/platform/store/use-store.ts";

interface TerminalPanelState {
  readonly open: boolean;
  readonly size: number;
  readonly collapsed: boolean;
  readonly active: string | null;
}

const initialState: TerminalPanelState = {
  open: false,
  size: 35,
  collapsed: false,
  active: null,
};
const storagePrefix = "rebase:terminal-panel:v1:";

interface BusyTerminal {
  readonly id: string;
  readonly command: string;
}

export type Terminals = ReturnType<typeof useTerminals>;

export function useTerminals(environmentId: string, scope: RepositoryScope) {
  const { repositoryId, worktreePath, logicalRepositoryId } = scope;
  const key = `${storagePrefix}${JSON.stringify([environmentId, logicalRepositoryId, worktreePath])}`;
  const store = useStoredStore(key, decodePanelState);
  const state = useStore(store);
  const update = useCallback(
    (change: Partial<TerminalPanelState>) =>
      store.set({ ...store.getSnapshot(), ...change }),
    [store],
  );
  const worktree = { repositoryId, worktreePath };
  const list = useEnvironmentQuery(TerminalsApi.list, worktree, {
    changes: "terminals",
  });
  const start = useCommand(TerminalsApi.open, { changes: "Terminals" });
  const closing = useCommand(TerminalsApi.close, { changes: "Terminals" });
  const errorToast = useErrorToast();
  const [opening, setOpening] = useWorktreeState<boolean>();
  const [busy, setBusy] = useWorktreeState<BusyTerminal>();
  const [focusing, setFocusing] = useState<string>();
  const terminals = list.data?.terminals ?? [];
  const active = activeTerminal(terminals, state.active);
  const empty = list.isSuccess && terminals.length === 0;

  useEffect(() => {
    if (state.open && empty && !opening) update({ open: false });
  }, [state.open, empty, opening, update]);

  const show = (id: string) => {
    update({ open: true, active: id });
    setFocusing(id);
  };
  const open = async () => {
    const result = await start.run({ cols: 80, rows: 24 });
    if (result._tag === "Ok") show(result.value.id);
    else
      errorToast.failure("openTerminal", result, {
        TerminalUnavailable: ({ detail }) => detail,
      });
  };
  const openExisting = async () => {
    const known = await list.refetch({ cancelRefetch: false });
    if (known.isError) errorToast.failure("openTerminal", known.error);
    if (known.data === undefined) return;
    const shown = activeTerminal(known.data.terminals, state.active);
    if (shown === undefined) await open();
    else show(shown.id);
  };
  const once = (action: () => Promise<void>) => {
    if (opening || !start.canRun) return;
    setOpening(true);
    void action().finally(() => setOpening(false));
  };

  return {
    worktreePath,
    terminals,
    active: active?.id,
    open: state.open,
    size: state.size,
    collapsed: state.collapsed,
    opening: opening === true,
    canCreate: start.canRun && opening !== true,
    focusing,
    focused: () => setFocusing(undefined),
    create: () => once(open),
    toggle: () => {
      if (state.open) update({ open: false });
      else if (active !== undefined) show(active.id);
      else once(list.isSuccess ? open : openExisting);
    },
    hide: () => update({ open: false }),
    select: show,
    close: async (id: string, stop?: string) => {
      const result = await closing.run({
        id,
        ...(stop === undefined ? {} : { stop }),
      });
      const failure = result._tag === "Ok" ? undefined : rejection(result);
      setBusy(
        failure?._tag === "TerminalBusy"
          ? { id, command: failure.command }
          : undefined,
      );
      if (failure?._tag !== "TerminalBusy")
        errorToast.failure("closeTerminal", result);
    },
    busy: terminals.some(({ id }) => id === busy?.id) ? busy : undefined,
    keep: () => setBusy(undefined),
    collapse: (collapsed: boolean) => update({ collapsed }),
    resize: (size: number) => update({ size }),
  };
}

function activeTerminal(terminals: readonly Terminal[], active: string | null) {
  return terminals.find(({ id }) => id === active) ?? terminals[0];
}

function decodePanelState(saved: unknown): TerminalPanelState {
  if (saved === null || typeof saved !== "object") return initialState;
  const value = (name: string) => Reflect.get(saved, name);
  const size = value("size");
  const active = value("active");
  return {
    open: value("open") === true,
    size:
      typeof size === "number" && size >= 5 && size <= 90
        ? size
        : initialState.size,
    collapsed: value("collapsed") === true,
    active: typeof active === "string" ? active : null,
  };
}
