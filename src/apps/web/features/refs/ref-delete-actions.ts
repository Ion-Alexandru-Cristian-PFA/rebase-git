import type {
  LocalBranch,
  RemoteBranch,
  RepositoryRefs,
  RepositoryRefTarget,
} from "#contracts/repository-refs/repository-refs.contract.ts";
import { type Action, submenu } from "#web/components/ui/action-menu.tsx";
import type { RefAction } from "#web/features/refs/ref-actions.ts";
import {
  type BranchTarget,
  confirmsFirst,
  type RefDeletion,
  upstreamBranches,
} from "#web/features/refs/ref-deletion.ts";
import { refTargetName } from "#web/features/refs/repository-refs.ts";
import { shortcutKeys } from "#web/features/shortcuts/shortcuts.tsx";

type RequestDeletion = (deletion: RefDeletion) => void;

export function branchDeleteMenu(
  branches: readonly LocalBranch[],
  refs: RepositoryRefs,
  {
    ask = false,
    checkedOut,
    readOnly,
  }: {
    readonly ask?: boolean;
    readonly checkedOut: string | undefined;
    readonly readOnly: string | undefined;
  },
  request: RequestDeletion,
): readonly RefAction[] {
  const upstreamOf = upstreamBranches(refs);
  const pairs = branches.map((branch) => {
    const upstream = branch.upstream?.gone
      ? undefined
      : upstreamOf(branch.upstream?.name);
    return {
      branch,
      counterpart: upstream?.name === branch.name ? upstream : undefined,
    };
  });
  const remotes = [
    ...new Set(pairs.flatMap(({ counterpart }) => counterpart?.remote ?? [])),
  ];
  const deletion = (
    targets: readonly (BranchTarget | undefined)[],
  ): RefDeletion | undefined =>
    targets.length === 0 || targets.some((target) => target === undefined)
      ? undefined
      : { kind: "branch", ask, branches: targets.filter(isDefined) };
  const remove = (
    fields: Omit<ActionFields, "group" | "run">,
    chosen: RefDeletion | undefined,
  ) => deleteAction(fields, chosen, request);
  const both = (branch: LocalBranch, counterpart: RemoteBranch | undefined) => {
    const local = targeted(branch);
    const remote = targeted(counterpart);
    if (local === undefined || (counterpart !== undefined && !remote))
      return undefined;
    return remote === undefined ? { local } : { local, remote };
  };
  return deleteMenu([
    remove(
      {
        id: "deleteLocal",
        label: "Local",
        reason: checkedOut,
        keys: shortcutKeys("delete"),
      },
      deletion(
        pairs.map(({ branch }) => {
          const local = targeted(branch);
          return local && { local };
        }),
      ),
    ),
    ...remotes.map((remote) =>
      remove(
        { id: `deleteOn:${remote}`, label: `On ${remote}`, reason: readOnly },
        deletion(
          pairs
            .filter(({ counterpart }) => counterpart?.remote === remote)
            .map(({ counterpart }) => {
              const target = targeted(counterpart);
              return target && { remote: target };
            }),
        ),
      ),
    ),
    ...(remotes.length === 1
      ? [
          remove(
            { id: "deleteBoth", label: "Both", reason: checkedOut },
            deletion(
              pairs.map(({ branch, counterpart }) => both(branch, counterpart)),
            ),
          ),
        ]
      : []),
  ]);
}

export function remoteDeleteMenu(
  targets: readonly Extract<RepositoryRefTarget, { _tag: "RemoteBranch" }>[],
  refs: RepositoryRefs,
  readOnly: string | undefined,
  request: RequestDeletion,
  ask = false,
): readonly RefAction[] {
  const chosen = new Set(targets.map(refTargetName));
  const branches = refs.remoteBranches.flatMap((branch) => {
    const remote = targeted(branch);
    return remote !== undefined &&
      chosen.has(refTargetName({ _tag: "RemoteBranch", ...branch }))
      ? [{ remote }]
      : [];
  });
  const [first] = targets;
  if (first === undefined || branches.length === 0) return [];
  return deleteMenu([
    deleteAction(
      {
        id: `deleteOn:${first.remote}`,
        label: "Delete",
        reason: readOnly,
        keys: shortcutKeys("delete"),
      },
      { kind: "branch", ask, branches },
      request,
    ),
  ]);
}

export function tagDeleteMenu(
  names: readonly string[],
  refs: RepositoryRefs,
  readOnly: string | undefined,
  request: RequestDeletion,
): readonly RefAction[] {
  const chosen = new Set(names);
  const tags = refs.tags.flatMap(({ name, object, target }) => {
    const oid = object ?? target;
    return chosen.has(name) && oid !== undefined ? [{ name, object: oid }] : [];
  });
  if (tags.length === 0) return [];
  const remotes = tagRemotes(refs);
  const remove = (
    fields: Omit<ActionFields, "group" | "run">,
    local: boolean,
    remote?: string,
  ) =>
    deleteAction(
      { ...fields, reason: readOnly },
      {
        kind: "tag",
        tags,
        local,
        ...(remote === undefined ? {} : { remote }),
        ...(local && remote === undefined && remotes.length > 0
          ? { otherRemotes: remotes }
          : {}),
      },
      request,
    );
  const [only] = remotes;
  return deleteMenu([
    remove(
      { id: "deleteLocal", label: "Local", keys: shortcutKeys("delete") },
      true,
    ),
    ...remotes.map((remote) =>
      remove(
        { id: `deleteOn:${remote}`, label: `On ${remote}` },
        false,
        remote,
      ),
    ),
    ...(remotes.length === 1 && only !== undefined
      ? [remove({ id: "deleteBoth", label: "Both" }, true, only)]
      : []),
  ]);
}

export function tagRemotes(refs: RepositoryRefs): readonly string[] {
  return refs.remoteProviders?.map(({ remote }) => remote) ?? [];
}

function deleteMenu(choices: readonly RefAction[]): readonly RefAction[] {
  const [first] = choices;
  if (first === undefined) return [];
  if (choices.length === 1)
    return [
      { ...first, label: first.label.endsWith("…") ? "Delete…" : "Delete" },
    ];
  return [submenu({ id: "delete", label: "Delete", group: "delete" }, choices)];
}

export interface ActionFields {
  readonly id: RefAction["id"];
  readonly label: string;
  readonly detail?: Action["detail"];
  readonly group?: Action["group"];
  readonly reason?: string | undefined;
  readonly keys?: readonly string[];
  readonly run: () => void;
}

export function action({
  reason,
  group,
  keys,
  ...fields
}: ActionFields): RefAction {
  return {
    ...fields,
    enabled: reason === undefined,
    ...(reason === undefined ? {} : { reason }),
    ...(group === undefined ? {} : { group }),
    ...(keys === undefined ? {} : { keys }),
  };
}

function deleteAction(
  fields: Omit<ActionFields, "group" | "run">,
  deletion: RefDeletion | undefined,
  request: RequestDeletion,
) {
  return action({
    ...fields,
    label:
      deletion !== undefined && confirmsFirst(deletion)
        ? `${fields.label}…`
        : fields.label,
    group: "delete",
    run: () => {
      if (deletion !== undefined) request(deletion);
    },
  });
}

function targeted<Ref extends { readonly target?: string | undefined }>(
  ref: Ref | undefined,
): (Ref & { readonly target: string }) | undefined {
  return ref?.target === undefined ? undefined : { ...ref, target: ref.target };
}

function isDefined<Value>(value: Value | undefined): value is Value {
  return value !== undefined;
}
