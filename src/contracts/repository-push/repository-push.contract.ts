import { z } from "zod";
import {
  repositoryCommand,
  repositoryQuery,
} from "#contracts/environment-connection/environment-route.contract.ts";
import {
  ObjectId,
  RefName,
  RemoteName,
  RemoteUrl,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";

export const PushDestination = z.object({
  remote: RemoteName,
  branch: RefName,
});
export type PushDestination = z.infer<typeof PushDestination>;

export const PushMode = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("FastForward"), sourceOid: ObjectId }),
  z.object({
    _tag: z.literal("ForceWithLease"),
    sourceOid: ObjectId,
    expectedOid: ObjectId,
  }),
]);
export type PushMode = z.infer<typeof PushMode>;

export const PushBranch = z.object({
  ...WorktreeScope.shape,
  branch: RefName,
  destination: PushDestination,
  setUpstream: z.boolean(),
  mode: PushMode,
});
export type PushBranch = z.infer<typeof PushBranch>;

export const RemoteBranchUpdated = z.object({
  destination: PushDestination,
  target: ObjectId,
});
export type RemoteBranchUpdated = z.infer<typeof RemoteBranchUpdated>;

export const ReadRemoteOnlyCommits = z.object({
  ...WorktreeScope.shape,
  branch: RefName,
  tip: ObjectId,
  remoteOid: ObjectId,
});
export type ReadRemoteOnlyCommits = z.infer<typeof ReadRemoteOnlyCommits>;

export const RemoteOnlyCommits = z.object({
  commits: z
    .array(
      z.object({
        oid: ObjectId,
        subject: z.string().max(512),
        author: z.string().max(256),
      }),
    )
    .max(20)
    .readonly(),
  leftByBranch: z.boolean(),
});
export type RemoteOnlyCommits = z.infer<typeof RemoteOnlyCommits>;

export const PushTags = z.object({
  ...WorktreeScope.shape,
  remote: RemoteName,
  tags: z.array(RefName).min(1).max(100).readonly(),
  confirmation: z.string().max(128).exactOptional(),
});
export type PushTags = z.infer<typeof PushTags>;

export const TagsPushed = z.object({
  remote: RemoteName,
  pushed: z.array(RefName).readonly(),
  upToDate: z.array(RefName).readonly(),
});
export type TagsPushed = z.infer<typeof TagsPushed>;

export const PushRejectedReason = z.enum([
  "RemoteMissing",
  "InvalidBranch",
  "TagExists",
  "PartlyPushed",
  "NonFastForward",
  "LeaseRejected",
  "SourceMoved",
  "HookDeclined",
  "Authentication",
  "Network",
]);
export type PushRejectedReason = z.infer<typeof PushRejectedReason>;

export const PushRejected = z.object({
  _tag: z.literal("PushRejected"),
  reason: PushRejectedReason,
  detail: z.string().max(2_048),
});
export type PushRejected = z.infer<typeof PushRejected>;

export const TagsUnpublished = z.object({
  _tag: z.literal("TagsUnpublished"),
  commits: z.int().positive().nullable(),
  fingerprint: z.string().max(128),
});
export type TagsUnpublished = z.infer<typeof TagsUnpublished>;

export const RepositoryPushApi = {
  push: repositoryCommand("repositories/push", {
    request: PushBranch,
    success: RemoteBranchUpdated,
    failure: PushRejected,
  }),
  verify: repositoryCommand("repositories/push/verify", {
    request: WorktreeScope.extend({
      destination: PushDestination,
      publish: z.object({ branch: RefName, target: ObjectId }).exactOptional(),
    }),
    success: ObjectId.nullable(),
    failure: PushRejected,
  }),
  remoteOnly: repositoryQuery("repositories/push/remote-only", {
    request: ReadRemoteOnlyCommits,
    success: RemoteOnlyCommits,
  }),
  pushTags: repositoryCommand("repositories/push/tags", {
    request: PushTags,
    success: TagsPushed,
    failure: z.discriminatedUnion("_tag", [PushRejected, TagsUnpublished]),
  }),
  addRemote: repositoryCommand("repositories/remotes/add", {
    request: WorktreeScope.extend({ url: RemoteUrl }),
    success: z.void(),
    failure: PushRejected,
  }),
};
