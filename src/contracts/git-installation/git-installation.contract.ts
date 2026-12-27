import { z } from "zod";
import { route } from "#contracts/environment-connection/environment-route.contract.ts";

export const minimumGitVersion = "2.36";

const Version = z.string().max(64);

export const GitInstallerDescription = z.object({
  passwordFor: z
    .object({ user: z.string().max(256), machine: z.string().max(256) })
    .nullable(),
  source: z.enum(["CommandLineTools", "GitCorePpa"]).nullable(),
});
export type GitInstallerDescription = z.infer<typeof GitInstallerDescription>;

export const InstalledGit = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("Ready"), version: Version }),
  z.object({
    _tag: z.literal("Outdated"),
    version: Version,
    installer: GitInstallerDescription.nullable(),
  }),
  z.object({
    _tag: z.literal("Missing"),
    installer: GitInstallerDescription.nullable(),
  }),
]);
export type InstalledGit = z.infer<typeof InstalledGit>;

export const GitInstallProgress = z.object({
  stage: z.enum(["Downloading", "Installing"]),
  percent: z.int().min(0).max(100).nullable(),
});
export type GitInstallProgress = z.infer<typeof GitInstallProgress>;

export const GitUpdate = z.object({
  version: Version.nullable(),
  installer: GitInstallerDescription,
});
export type GitUpdate = z.infer<typeof GitUpdate>;

export const GitInstallation = z.object({
  git: InstalledGit,
  update: GitUpdate.nullable(),
  progress: GitInstallProgress.nullable(),
});
export type GitInstallation = z.infer<typeof GitInstallation>;

export const GitInstallRejected = z.object({
  _tag: z.literal("GitInstallRejected"),
  reason: z.enum(["PasswordNeeded", "WrongPassword", "NotAllowed", "Failed"]),
  detail: z.string().max(16_384),
});
export type GitInstallRejected = z.infer<typeof GitInstallRejected>;

export const GitInstallationApi = {
  read: route("git-installation/read", { success: GitInstallation }),
  install: route("git-installation/install", {
    request: z.object({ password: z.string().min(1).max(1_024).nullable() }),
    success: GitInstallation,
    failure: GitInstallRejected,
  }),
};
