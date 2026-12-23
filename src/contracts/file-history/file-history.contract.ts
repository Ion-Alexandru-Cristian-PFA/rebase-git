import { z } from "zod";
import { repositoryQuery } from "#contracts/environment-connection/environment-route.contract.ts";
import {
  ObjectId,
  RepositoryPath,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";
import {
  ChangedLines,
  ChangesFailure,
} from "#contracts/repository-changes/repository-changes.contract.ts";

export const fileHistoryPage = 100;
export const maximumFileHistory = 5_000;

export const FileRevision = z.object({ oid: ObjectId, path: RepositoryPath });
export type FileRevision = z.infer<typeof FileRevision>;

export const ReadFileHistory = z.object({
  ...WorktreeScope.shape,
  path: RepositoryPath,
  head: ObjectId.optional(),
  from: FileRevision.optional(),
  skip: z
    .int()
    .min(0)
    .max(maximumFileHistory - fileHistoryPage),
  limit: z.int().min(1).max(fileHistoryPage),
});
export type ReadFileHistory = z.infer<typeof ReadFileHistory>;

export const FileHistoryEntry = z.object({
  oid: ObjectId,
  parentOid: ObjectId.nullable(),
  subject: z.string().max(1_024),
  author: z.string().max(256),
  authoredAt: z.int(),
  path: RepositoryPath,
  previousPath: RepositoryPath.nullable(),
  status: z.enum(["A", "M", "D", "R", "T"]),
  lines: ChangedLines,
});
export type FileHistoryEntry = z.infer<typeof FileHistoryEntry>;

export const FileHistory = z.object({
  entries: z.array(FileHistoryEntry).max(maximumFileHistory).readonly(),
  start: ObjectId.nullable(),
  root: FileRevision.nullable(),
  complete: z.boolean(),
});
export type FileHistory = z.infer<typeof FileHistory>;

export const FileHistoryApi = {
  read: repositoryQuery("repositories/files/history", {
    request: ReadFileHistory,
    success: FileHistory,
    failure: ChangesFailure,
  }),
};
