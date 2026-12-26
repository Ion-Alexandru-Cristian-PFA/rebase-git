import { skipToken } from "@tanstack/react-query";
import { useState } from "react";
import { BranchDetailsApi } from "#contracts/branch-details/branch-details.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import type { DropTarget } from "#web/features/branch-details/detailed-row.tsx";
import {
  type BranchesSidebarGroupRow,
  type DetailOptions,
  groupId,
  type RowDetails,
} from "#web/features/branch-details/detailed-rows.ts";
import { useExperiments } from "#web/features/experiments/experiments.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export interface GroupEdit {
  readonly rowId: string;
  readonly names: readonly string[];
  readonly renames?: string;
}

type Dragged =
  | { readonly kind: "branches"; readonly names: readonly string[] }
  | { readonly kind: "group"; readonly name: string };

export type BranchGrouping = ReturnType<typeof useBranchGrouping>;

export function useBranchDetails(shown: boolean) {
  const repositoryId = useRepositoryScope()?.repositoryId;
  const { branchDetails, branchGroups: groups } = useExperiments();
  const { data } = useEnvironmentQuery(
    BranchDetailsApi.read,
    repositoryId === undefined ? skipToken : { repositoryId },
    { changes: "refs", enabled: shown && branchDetails, persist: "query" },
  );
  return {
    offered: branchDetails,
    data: shown && branchDetails ? data : undefined,
    groups,
  };
}

export function useBranchGrouping({
  data,
  groups,
  expand,
  onDone,
  writable,
}: Partial<DetailOptions> & {
  readonly expand: (id: string) => void;
  readonly onDone: () => void;
  readonly writable: boolean;
}) {
  const command = useCommand(BranchDetailsApi.group);
  const ordering = useCommand(BranchDetailsApi.order);
  const errorToast = useErrorToast();
  const [edit, setEdit] = useState<GroupEdit>();
  const [dragged, setDragged] = useState<Dragged>();
  const [over, setOver] = useState<{ rowId: string; group?: string }>();
  const groupOf = new Map(
    data?.branches.map(({ name, group }) => [name, group]),
  );
  const order = data?.groups ?? [];
  const groupNames = order.toSorted((left, right) => left.localeCompare(right));

  const move = async (
    names: readonly string[],
    group: string | null,
    renames?: string,
  ) => {
    if (group !== null) expand(groupId(group));
    errorToast.failure(
      "groupBranches",
      await command.run({
        names,
        group,
        ...(renames === undefined ? {} : { renames }),
      }),
    );
  };
  const place = async (group: string, target: string) =>
    errorToast.failure(
      "orderGroups",
      await ordering.run({
        groups: order
          .filter((name) => name !== group)
          .toSpliced(order.indexOf(target), 0, group),
      }),
    );
  const changes = (names: readonly string[], group: string | null) =>
    names.some((name) => (groupOf.get(name) ?? null) !== group);
  const action = (
    id: string,
    label: string,
    run: () => void,
    takesFocus = false,
  ): Action => ({
    id,
    label,
    group: "edit",
    enabled: writable,
    ...(writable ? {} : { reason: "Read only" }),
    takesFocus,
    run,
  });

  const drop = (
    rowId: string,
    group: string | undefined,
    carries: Dragged | undefined,
    endsGroup: boolean,
  ): DropTarget => {
    const landing = () => {
      if (dragged === undefined) return undefined;
      if (dragged.kind === "branches") {
        const { names } = dragged;
        return changes(names, group ?? null)
          ? () => void move(names, group ?? null)
          : undefined;
      }
      const { name } = dragged;
      return group === undefined || group === name
        ? undefined
        : () => void place(name, group);
    };
    const land = landing();
    const mark = () => {
      if (land === undefined || dragged === undefined || over === undefined)
        return undefined;
      if (dragged.kind === "branches")
        return over.rowId === rowId ? "into" : undefined;
      if (group === undefined || over.group !== group) return undefined;
      if (order.indexOf(group) < order.indexOf(dragged.name))
        return rowId === groupId(group) ? "above" : undefined;
      return endsGroup ? "below" : undefined;
    };
    const stop = () => {
      setDragged(undefined);
      setOver(undefined);
    };
    return {
      mark: mark(),
      draggable: writable && groups === true && carries !== undefined,
      onDragStart: (event) => {
        if (carries === undefined) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(
          "text/plain",
          carries.kind === "branches" ? carries.names.join("\n") : carries.name,
        );
        setDragged(carries);
      },
      onDragEnter: () =>
        setOver({ rowId, ...(group === undefined ? {} : { group }) }),
      onDragOver: (event) => {
        if (land !== undefined) event.preventDefault();
      },
      onDrop: (event) => {
        event.preventDefault();
        stop();
        land?.();
      },
      onDragEnd: stop,
    };
  };

  return {
    edit,
    cancel: () => {
      setEdit(undefined);
      onDone();
    },
    submit: async (name: string) => {
      if (edit === undefined) return;
      setEdit(undefined);
      onDone();
      if (name !== edit.renames) await move(edit.names, name, edit.renames);
    },
    branchActions: (
      names: readonly string[],
      rowId: string,
    ): readonly Action[] => {
      if (data === undefined || !groups || names.length === 0) return [];
      const create = action(
        "newGroup",
        "New group…",
        () => setEdit({ rowId, names }),
        true,
      );
      const others = groupNames.filter((group) => changes(names, group));
      return [
        others.length === 0
          ? create
          : submenu(
              { id: "moveToGroup", label: "Move to group", group: "edit" },
              [
                ...others.map((group) =>
                  action(groupId(group), group, () => void move(names, group)),
                ),
                create,
              ],
            ),
        ...(changes(names, null)
          ? [
              action(
                "leaveGroup",
                "Remove from group",
                () => void move(names, null),
              ),
            ]
          : []),
      ];
    },
    groupActions: ({
      above,
      below,
      id: rowId,
      members: names,
      name,
    }: BranchesSidebarGroupRow): readonly Action[] => [
      action(
        "renameGroup",
        "Rename…",
        () => setEdit({ rowId, names, renames: name }),
        true,
      ),
      ...(above === undefined
        ? []
        : [action("groupUp", "Move up", () => void place(name, above))]),
      ...(below === undefined
        ? []
        : [action("groupDown", "Move down", () => void place(name, below))]),
      action("ungroup", "Ungroup", () => void move(names, null)),
    ],
    dropOnGroup: ({ expanded, id, name }: BranchesSidebarGroupRow) =>
      drop(id, name, { kind: "group", name }, !expanded),
    dropOnBranch: (
      rowId: string,
      { group, last }: RowDetails,
      names: readonly string[],
    ) =>
      drop(
        rowId,
        group,
        names.length === 0 ? undefined : { kind: "branches", names },
        last,
      ),
  };
}
