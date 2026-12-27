import { z } from "zod";
import { route } from "#contracts/environment-connection/environment-route.contract.ts";

export const CliUpdate = z.object({
  version: z.string(),
  restartable: z.boolean(),
  progress: z.int().min(0).max(100).nullable(),
});
export type CliUpdate = z.infer<typeof CliUpdate>;

export const CliUpdateFailed = z.object({
  _tag: z.literal("CliUpdateFailed"),
  detail: z.string(),
});
export type CliUpdateFailed = z.infer<typeof CliUpdateFailed>;

export const CliUpdatesApi = {
  read: route("cli-updates/read", { success: CliUpdate.nullable() }),
  install: route("cli-updates/install", {
    request: z.object({ version: z.string() }),
    success: z.object({}),
    failure: CliUpdateFailed,
  }),
};
