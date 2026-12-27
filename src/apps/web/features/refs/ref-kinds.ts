import type { RouteFailure } from "#contracts/environment-connection/environment-route.contract.ts";
import type {
  BranchUpstreamTarget,
  RepositoryBranchesApi,
} from "#contracts/repository-refs/repository-branches.contract.ts";
import type { RepositoryRefs } from "#contracts/repository-refs/repository-refs.contract.ts";
import type {
  RepositoryTagsApi,
  TagRejected,
} from "#contracts/repository-refs/repository-tags.contract.ts";
import {
  describeFailure,
  type FailureMessages,
  rejection,
} from "#web/platform/query/request-failure.ts";
import type { CommandFailure } from "#web/platform/query/use-command.ts";

export type RefKind = "branch" | "tag";

export const refKinds = {
  branch: { noun: "branch", plural: "branches", title: "Branch" },
  tag: { noun: "tag", plural: "tags", title: "Tag" },
} as const satisfies Record<RefKind, unknown>;

export interface StartPoint {
  readonly label: string;
  readonly name: string;
  readonly oid: string;
  readonly track?: BranchUpstreamTarget;
}

export type RefRoute =
  | (typeof RepositoryBranchesApi)[keyof typeof RepositoryBranchesApi]
  | (typeof RepositoryTagsApi)[keyof typeof RepositoryTagsApi];

export function commitStartPoint(oid: string): StartPoint {
  return { label: oid.slice(0, 8), name: "", oid };
}

export const unbornProblem = "No commits yet.";

export function refNameFrom(text: string) {
  return text.trim().replaceAll(/\s+/g, "-");
}

export function refNameProblem(
  kind: RefKind,
  name: string,
  existing: readonly { readonly name: string }[],
  current?: string,
): string | undefined {
  const { noun, plural, title } = refKinds[kind];
  if (name.length === 0) return `Enter a ${noun} name.`;
  if (!isValidRefName(name)) return `Invalid ${noun} name`;
  for (const { name: other } of existing) {
    if (other === current) continue;
    if (other === name) return `${title} already exists`;
    if (name.startsWith(`${other}/`))
      return `${other} is a ${noun}, not a folder.`;
    if (other.startsWith(`${name}/`))
      return `${name} is a folder of ${plural}.`;
  }
  return undefined;
}

export function branchNameProblem(
  { branches, remoteBranches }: RepositoryRefs,
  name: string,
  current?: string,
): string | undefined {
  return (
    refNameProblem("branch", name, branches, current) ??
    (name !== current &&
    remoteBranches.some((branch) => `${branch.remote}/${branch.name}` === name)
      ? `${name} is a remote branch.`
      : undefined)
  );
}

function isValidRefName(name: string) {
  if (name === "HEAD" || name === "@" || name.startsWith("-")) return false;
  if ([...name].some(isControlOrSpace)) return false;
  if (/[~^:?*[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$/.test(name)) return false;
  return name
    .split("/")
    .every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}

function isControlOrSpace(character: string) {
  const code = character.charCodeAt(0);
  return code <= 0x20 || code === 0x7f;
}

export function namingFailure(name: string, failure: CommandFailure<RefRoute>) {
  const rejected = rejection(failure);
  const naming =
    rejected?._tag === "InvalidBranchName" ||
    rejected?._tag === "BranchExists" ||
    (rejected?._tag === "TagRejected" && namingReasons.has(rejected.reason));
  return naming
    ? describeFailure(failure, refFailureMessages(name))
    : undefined;
}

const namingReasons = new Set<TagRejected["reason"]>([
  "Exists",
  "InvalidName",
  "MessageRequired",
]);

export function refFailureMessages(
  name: string,
): FailureMessages<RouteFailure<RefRoute>> {
  return {
    InvalidBranchName: () => "Invalid branch name",
    BranchExists: () => "Branch already exists",
    BranchMoved: ({ name }) => `${name} changed since it was shown.`,
    TagRejected: ({ reason, name: rejected = name }) =>
      tagRejection(rejected, reason),
  };
}

function tagRejection(name: string, reason: TagRejected["reason"]) {
  switch (reason) {
    case "Exists":
      return "Tag already exists";
    case "InvalidName":
      return "Invalid tag name";
    case "MessageRequired":
      return "Your Git settings sign every tag. Add a message.";
    case "Moved":
      return `${name} changed since it was shown.`;
    case "RemoteDiffers":
      return `The remote's ${name} is not the tag you have. It was kept.`;
  }
}
