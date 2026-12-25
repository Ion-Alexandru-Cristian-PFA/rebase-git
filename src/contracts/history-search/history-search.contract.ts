import { z } from "zod";
import { streamRoute } from "#contracts/environment-connection/environment-route.contract.ts";
import { RepositoryRejected } from "#contracts/git/git-failures.contract.ts";
import {
  ObjectId,
  RepositoryPath,
  WorktreeScope,
} from "#contracts/git/git-values.contract.ts";

export const maximumMatches = 1_000;

export const SearchRequest = z.object({
  ...WorktreeScope.shape,
  within: z.enum(["Changes", "Messages"]),
  text: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[^\n\r\0]+$/),
  path: RepositoryPath.exactOptional(),
  roots: z.array(ObjectId).min(1).max(40_512).readonly(),
});
export type SearchRequest = z.infer<typeof SearchRequest>;

export const SearchMatch = z.object({
  oid: ObjectId,
  paths: z.array(RepositoryPath).max(10_000).readonly(),
  line: z.string().max(1_000).exactOptional(),
});
export type SearchMatch = z.infer<typeof SearchMatch>;

export const SearchUpdate = z.discriminatedUnion("_tag", [
  z.object({
    _tag: z.literal("SearchMatches"),
    matches: z.array(SearchMatch).max(256).readonly(),
  }),
  z.object({
    _tag: z.literal("SearchProgress"),
    percent: z.int().min(0).max(100),
  }),
]);
export type SearchUpdate = z.infer<typeof SearchUpdate>;

export const HistorySearchApi = {
  search: streamRoute("repositories/history/search", {
    request: SearchRequest,
    success: SearchUpdate,
    failure: RepositoryRejected,
  }),
};
