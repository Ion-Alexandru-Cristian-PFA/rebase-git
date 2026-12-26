import { skipToken } from "@tanstack/react-query";
import { type DragEvent, useState } from "react";
import { BranchDetailsApi } from "#contracts/branch-details/branch-details.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import {
  type BranchesSidebarGroupRow,
  type DetailOptions,
  groupId,
} from "#web/features/branch-details/detailed-rows.ts";
import { useExperiments } from "#web/features/experiments/experiments.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

export interface GroupEdit {
  readonly rowId: string;
  readonly names: readonly string[];
  readonly initial: string;
}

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
  const errorToast = useErrorToast();
  const [edit, setEdit] = useState<GroupEdit>();
  const [dragged, setDragged] = useState<readonly string[]>();
  const [over, setOver] = useState<string>();
  const groupOf = new Map(
    data?.branches.map(({ name, group }) => [name, group]),
  );
  const groupNames = [
    ...new Set([...groupOf.values()].flatMap((group) => group ?? [])),
  ].sort((left, right) => left.localeCompare(right));

  const move = async (names: readonly string[], group: string | null) => {
    if (group !== null) expand(groupId(group));
    errorToast.failure("groupBranches", await command.run({ names, group }));
  };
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
      if (name !== edit.initial) await move(edit.names, name);
    },
    branchActions: (
      names: readonly string[],
      rowId: string,
    ): readonly Action[] => {
      if (data === undefined || !groups || names.length === 0) return [];
      const create = action(
        "newGroup",
        "New group…",
        () => setEdit({ rowId, names, initial: "" }),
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
      id: rowId,
      members: names,
      name: initial,
    }: BranchesSidebarGroupRow): readonly Action[] => [
      action(
        "renameGroup",
        "Rename…",
        () => setEdit({ rowId, names, initial }),
        true,
      ),
      action("ungroup", "Ungroup", () => void move(names, null)),
    ],
    dropOn: (
      rowId: string,
      group: string | undefined,
      carries: readonly string[],
    ) => {
      const target = group ?? null;
      const accepted = dragged !== undefined && changes(dragged, target);
      const stop = () => {
        setDragged(undefined);
        setOver(undefined);
      };
      return {
        over: accepted && over === rowId,
        draggable: writable && groups === true && carries.length > 0,
        onDragStart: (event: DragEvent) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", carries.join("\n"));
          setDragged(carries);
        },
        onDragEnter: () => setOver(rowId),
        onDragOver: (event: DragEvent) => {
          if (accepted) event.preventDefault();
        },
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          stop();
          if (accepted) void move(dragged, target);
        },
        onDragEnd: stop,
      };
    },
  };
}
