import { skipToken } from "@tanstack/react-query";
import { type DragEvent, useState } from "react";
import {
  type ArrangeBranches,
  BranchFamiliesApi,
} from "#contracts/branch-families/branch-families.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import {
  ancestorsOf,
  type BranchesSidebarGroupRow,
  type FamilyOptions,
  familyId,
  groupId,
  parentsOf,
} from "#web/features/branch-families/family-tree.ts";
import { useExperiments } from "#web/features/experiments/experiments.tsx";
import { useErrorToast } from "#web/features/notifications/notifications.tsx";
import { useEnvironmentQuery } from "#web/platform/query/environment-query.ts";
import { useRepositoryScope } from "#web/platform/query/repository-scope.tsx";
import { useCommand } from "#web/platform/query/use-command.ts";

type Place = ArrangeBranches["place"];

export interface ArrangeEdit {
  readonly rowId: string;
  readonly place: Place["_tag"];
  readonly names: readonly string[];
  readonly initial: string;
}

export type BranchArranging = ReturnType<typeof useBranchArranging>;

export function useBranchFamilies(shown: boolean) {
  const repositoryId = useRepositoryScope()?.repositoryId;
  const { branchFamilies, branchGroups: groups } = useExperiments();
  const { data } = useEnvironmentQuery(
    BranchFamiliesApi.read,
    repositoryId === undefined ? skipToken : { repositoryId },
    { changes: "refs", enabled: shown && branchFamilies, persist: "query" },
  );
  return {
    offered: branchFamilies,
    data: shown && branchFamilies ? data : undefined,
    groups,
  };
}

export function useBranchArranging({
  data,
  groups,
  expand,
  onDone,
  writable,
}: Partial<FamilyOptions> & {
  readonly expand: (id: string) => void;
  readonly onDone: () => void;
  readonly writable: boolean;
}) {
  const command = useCommand(BranchFamiliesApi.arrange);
  const errorToast = useErrorToast();
  const [edit, setEdit] = useState<ArrangeEdit>();
  const [dragged, setDragged] = useState<readonly string[]>();
  const [over, setOver] = useState<string>();
  const branches = new Map(
    data?.branches.map((branch) => [branch.name, branch]),
  );
  const parents = data === undefined ? new Map() : parentsOf(data);
  const groupNames = [
    ...new Set(data?.branches.flatMap(({ group }) => group ?? [])),
  ].sort((left, right) => left.localeCompare(right));

  const arrange = async (names: readonly string[], place: Place) => {
    if (place.name !== null)
      expand(
        place._tag === "Parent" ? familyId(place.name) : groupId(place.name),
      );
    errorToast.failure("arrangeBranches", await command.run({ names, place }));
  };
  const canBeParent = (names: readonly string[], parent: string) =>
    !names.includes(parent) &&
    !ancestorsOf(parents, parent).some((above) => names.includes(above));
  const accepts = (names: readonly string[], { _tag, name }: Place) =>
    name !== null &&
    (_tag === "Group"
      ? names.some((branch) => branches.get(branch)?.group !== name)
      : canBeParent(names, name) &&
        names.some((branch) => {
          const { group, parent = data?.trunk } = branches.get(branch) ?? {};
          return group !== undefined || parent !== name;
        }));
  const reason = writable ? {} : { reason: "Read only" };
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
    ...reason,
    takesFocus,
    run,
  });

  const groupActionsFor = (names: readonly string[], rowId: string) => {
    if (!groups) return [];
    const create = (label: string) =>
      action(
        "newGroup",
        label,
        () => setEdit({ rowId, place: "Group", names, initial: "" }),
        true,
      );
    const others = groupNames.filter((name) =>
      accepts(names, { _tag: "Group", name }),
    );
    const grouped = names.some(
      (name) => branches.get(name)?.group !== undefined,
    );
    return [
      others.length === 0
        ? create("New group…")
        : submenu(
            { id: "moveToGroup", label: "Move to group", group: "edit" },
            [
              ...others.map((name) =>
                action(
                  groupId(name),
                  name,
                  () => void arrange(names, { _tag: "Group", name }),
                ),
              ),
              create("New group…"),
            ],
          ),
      ...(grouped
        ? [
            action(
              "leaveGroup",
              "Remove from group",
              () => void arrange(names, { _tag: "Group", name: null }),
            ),
          ]
        : []),
    ];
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
      if (name !== edit.initial)
        await arrange(edit.names, { _tag: edit.place, name });
    },
    canBeParent,
    branchActions: (
      selected: readonly string[],
      rowId: string,
    ): readonly Action[] => {
      const names = selected.filter((name) => name !== data?.trunk);
      if (data === undefined || names.length === 0) return [];
      return [
        action(
          "setParent",
          "Set parent…",
          () => setEdit({ rowId, place: "Parent", names, initial: "" }),
          true,
        ),
        ...groupActionsFor(names, rowId),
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
        () => setEdit({ rowId, place: "Group", names, initial }),
        true,
      ),
      action(
        "ungroup",
        "Ungroup",
        () => void arrange(names, { _tag: "Group", name: null }),
      ),
    ],
    dropOn: (rowId: string, place: Place, carries: readonly string[]) => {
      const accepted = dragged !== undefined && accepts(dragged, place);
      const stop = () => {
        setDragged(undefined);
        setOver(undefined);
      };
      return {
        over: accepted && over === rowId,
        draggable: writable && carries.length > 0,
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
          if (accepted) void arrange(dragged, place);
        },
        onDragEnd: stop,
      };
    },
  };
}
