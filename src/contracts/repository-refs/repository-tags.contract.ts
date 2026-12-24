import { z } from "zod";
import {
  repositoryCommand,
  repositoryQuery,
} from "#contracts/environment-connection/environment-route.contract.ts";
import { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  ObjectId,
  RefName,
  RemoteName,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";
import {
  RefMissing,
  RepositoryTag,
} from "#contracts/repository-refs/repository-refs.contract.ts";

const TagMessage = z.string().min(1).max(65_536);

export const CreateRepositoryTag = z.object({
  ...WorktreeScope.shape,
  name: RefName,
  target: ObjectId,
  message: TagMessage.optional(),
});
export type CreateRepositoryTag = z.infer<typeof CreateRepositoryTag>;

export const DeletedTag = z.object({ name: RefName, object: ObjectId });
export type DeletedTag = z.infer<typeof DeletedTag>;

export const DeleteRepositoryTags = z.object({
  ...WorktreeScope.shape,
  tags: z.array(DeletedTag).min(1).max(1_000).readonly(),
  local: z.boolean(),
  remote: RemoteName.optional(),
});
export type DeleteRepositoryTags = z.infer<typeof DeleteRepositoryTags>;

export const ReadRepositoryTag = z.object({
  ...WorktreeScope.shape,
  name: RefName,
});
export type ReadRepositoryTag = z.infer<typeof ReadRepositoryTag>;

export const RepositoryTagAnnotation = z.object({
  name: RefName,
  object: ObjectId,
  target: ObjectId,
  tagger: z.object({
    name: z.string().max(512),
    date: z.string().max(64),
  }),
  message: z.string().max(65_536),
  signed: z.boolean(),
});
export type RepositoryTagAnnotation = z.infer<typeof RepositoryTagAnnotation>;

export const TagRejected = z.object({
  _tag: z.literal("TagRejected"),
  reason: z.enum([
    "InvalidName",
    "Exists",
    "MessageRequired",
    "Moved",
    "RemoteDiffers",
  ]),
  name: RefName.exactOptional(),
});
export type TagRejected = z.infer<typeof TagRejected>;

const TagDeletionFailure = z.discriminatedUnion("_tag", [
  RefMissing,
  TagRejected,
]);

export const RepositoryTagsDeleted = z.object({
  deleted: z.array(RefName).max(1_000).readonly(),
  failure: z.union([TagDeletionFailure, RepositoryRejected]).exactOptional(),
});
export type RepositoryTagsDeleted = z.infer<typeof RepositoryTagsDeleted>;

export const RepositoryTagsApi = {
  create: repositoryCommand("repositories/tags/create", {
    request: CreateRepositoryTag,
    success: RepositoryTag,
    failure: TagRejected,
  }),
  delete: repositoryCommand("repositories/tags/delete", {
    request: DeleteRepositoryTags,
    success: RepositoryTagsDeleted,
    failure: TagDeletionFailure,
  }),
  annotation: repositoryQuery("repositories/tags/annotation", {
    request: ReadRepositoryTag,
    success: RepositoryTagAnnotation,
    failure: RefMissing,
  }),
};
