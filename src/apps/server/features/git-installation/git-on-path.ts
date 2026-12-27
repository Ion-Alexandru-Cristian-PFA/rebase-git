import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, join } from "node:path";

const windows = process.platform === "win32";

export const windowsGitDirectories = {
  everyone: join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "cmd"),
  user: join(process.env.LOCALAPPDATA ?? "", "Programs", "Git", "cmd"),
};

const knownGitDirectories = windows
  ? Object.values(windowsGitDirectories)
  : process.platform === "darwin"
    ? ["/opt/homebrew/bin", "/usr/local/bin"]
    : [];

export async function findOnPath(command: string) {
  const file = windows ? `${command}.exe` : command;
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") continue;
    const path = join(directory, file);
    if (await isExecutable(path)) return path;
  }
  return undefined;
}

export async function preferInstalledGit() {
  for (const directory of knownGitDirectories) {
    if (!(await isExecutable(join(directory, windows ? "git.exe" : "git"))))
      continue;
    const path = process.env.PATH ?? "";
    if (path.split(delimiter)[0] === directory) return false;
    process.env.PATH = `${directory}${delimiter}${path}`;
    return true;
  }
  return false;
}

export function isExecutable(path: string) {
  return access(path, constants.X_OK).then(
    () => true,
    () => false,
  );
}
